import fs from "node:fs/promises";
import path from "node:path";

const TYPES: Record<string, string> = {
  csv: "text/csv", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif", txt: "text/plain",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", webm: "audio/webm", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg",
};
const SAFE_SEGMENT = /^(?!\.)[\w.-]+$/;

const problem = (status: number, message: string) => Response.json({ statusCode: String(status), error: message, message }, { status });
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

function located(root: string, name: string) {
  const segments = name.split("/");
  if (segments.length < 2 || !segments.every(segment => SAFE_SEGMENT.test(segment))) return null;
  return path.join(root, ...segments);
}

async function contents(body: RequestInit["body"] | undefined) {
  if (body instanceof FormData) {
    const file = [...body.values()].find(value => value instanceof Blob);
    return file ? new Uint8Array(await file.arrayBuffer()) : null;
  }
  return body ? new Uint8Array(await new Response(body).arrayBuffer()) : null;
}

async function save(file: string, bytes: Uint8Array, replace: boolean) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  if (!replace) return fs.writeFile(file, bytes, { flag: "wx" });
  const partial = `${file}.${process.pid}.partial`;
  await fs.writeFile(partial, bytes);
  await fs.rename(partial, file);
}

async function read(file: string) {
  try { return new Response(new Uint8Array(await fs.readFile(file)), { headers: { "content-type": TYPES[path.extname(file).slice(1)] ?? "application/octet-stream" } }); }
  catch (error) { if (missing(error)) return problem(404, "Object not found"); throw error; }
}

async function list(folder: string, limit: number) {
  try { return Response.json((await fs.readdir(folder)).filter(name => !name.endsWith(".partial")).sort().slice(0, limit).map(name => ({ name }))); }
  catch (error) { if (missing(error)) return Response.json([]); throw error; }
}

export function filesFetch(root: string, allowed: (workspaceId: string) => Promise<boolean>): typeof fetch {
  return async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    const name = decodeURIComponent(pathname.replace(/^.*\/storage\/v1\/object\//, "")).replace(/^authenticated\//, "");
    const method = init?.method ?? "GET";
    const options = typeof init?.body === "string" ? JSON.parse(init.body) as { prefix?: string; limit?: number; prefixes?: string[] } : {};
    if (method === "POST" && name.startsWith("list/")) {
      const folder = located(root, `${name.slice(5)}/${options.prefix ?? ""}`);
      return folder && await allowed(options.prefix ?? "") ? list(folder, options.limit ?? 100) : problem(400, "Unknown folder");
    }
    if (method === "DELETE" && options.prefixes) {
      const removed: { name: string }[] = [];
      for (const prefix of options.prefixes) {
        const file = located(root, `${name}/${prefix}`);
        if (!file || !await allowed(prefix.split("/")[0] ?? "")) return problem(400, "Unknown file");
        try { await fs.rm(file); removed.push({ name: prefix }); } catch (error) { if (!missing(error)) throw error; }
      }
      return Response.json(removed);
    }
    const file = located(root, name);
    if (!file || !await allowed(name.split("/")[1] ?? "")) return problem(400, "Unknown file");
    if (method === "GET") return read(file);
    const bytes = await contents(init?.body);
    if (!bytes) return problem(400, "No file was sent");
    try { await save(file, bytes, new Headers(init?.headers).get("x-upsert") === "true"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return problem(409, "The resource already exists"); throw error; }
    return Response.json({ Id: name, Key: name });
  };
}
