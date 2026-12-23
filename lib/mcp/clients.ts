import "server-only";
import { lookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { z } from "zod";
import { serviceDb } from "@/lib/service-db";
import { isLoopback } from "./address";

export type McpClient = { id: string; name: string; redirectUris: string[]; host: string | null };

const MAX_DOCUMENT_BYTES = 64_000;
const DOCUMENT_TIMEOUT_MS = 5000;
const DOCUMENT_CACHE_MS = 300_000;
const MAX_CLIENTS = 200;
const UNUSED_CLIENT_MS = 86_400_000;

const privateV4 = new BlockList(), publicV6 = new BlockList(), tunnelV6 = new BlockList();
for (const [address, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) privateV4.addSubnet(address, prefix, "ipv4");
publicV6.addSubnet("2000::", 3, "ipv6");
tunnelV6.addSubnet("2002::", 16, "ipv6");
tunnelV6.addSubnet("2001::", 32, "ipv6");

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !privateV4.check(address, "ipv4");
  return family === 6 && publicV6.check(address, "ipv6") && !tunnelV6.check(address, "ipv6");
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 4);
    const [first] = addresses;
    if (!first || !addresses.every(item => isPublicAddress(item.address))) return callback(new Error("This client's address is not public"), "", 4);
    if (options.all) return callback(null, addresses);
    callback(null, first.address, first.family);
  });
};

function documentUrl(id: string): URL | null {
  if (id.length > 500 || !id.startsWith("https://")) return null;
  let url: URL;
  try { url = new URL(id); } catch { return null; }
  const plain = url.pathname !== "/" && !url.hash && !url.username && !url.password && !isIP(url.hostname.replace(/^\[|\]$/g, ""));
  return plain && url.href === id ? url : null;
}

function download(url: URL): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const call = request(url, { lookup: publicLookup, signal: AbortSignal.timeout(DOCUMENT_TIMEOUT_MS), headers: { accept: "application/json" } }, response => {
    if (response.statusCode !== 200) { response.destroy(); return reject(new Error("This client's details are not available")); }
    const chunks: Buffer[] = [];
    let size = 0;
    response.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_DOCUMENT_BYTES) response.destroy(new Error("This client's details are too large"));
      else chunks.push(chunk);
    });
    response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    response.on("error", reject);
  });
  call.on("error", reject);
  call.end();
  return promise;
}

export function allowedRedirect(uri: string) {
  let url: URL;
  try { url = new URL(uri); } catch { return false; }
  return !url.hash && !url.username && !url.password && (url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname)));
}

const clientName = z.string().trim().transform(name => name.replace(/[\p{C}\s]+/gu, " ").slice(0, 80)).pipe(z.string().min(1));
const redirectUris = z.array(z.string().max(2000).refine(allowedRedirect, "Redirect addresses must be https or on this computer")).min(1).max(10);
const documentSchema = z.object({ client_id: z.string(), client_name: clientName, redirect_uris: redirectUris, token_endpoint_auth_method: z.literal("none").optional() });
export const registrationSchema = z.object({
  client_name: clientName.catch("MCP client"), redirect_uris: redirectUris,
  token_endpoint_auth_method: z.string().max(100).optional(), grant_types: z.array(z.string().max(100)).max(10).optional(), response_types: z.array(z.string().max(100)).max(10).optional(),
});

const documents = new Map<string, { client: McpClient; until: number }>();

async function documentClient(url: URL): Promise<McpClient> {
  const known = documents.get(url.href);
  if (known && known.until > Date.now()) return known.client;
  const parsed = documentSchema.parse(JSON.parse(await download(url)));
  if (parsed.client_id !== url.href) throw new Error("This client's details do not match its address");
  const client = { id: url.href, name: parsed.client_name, redirectUris: parsed.redirect_uris, host: url.hostname };
  if (documents.size >= 100) documents.clear();
  documents.set(url.href, { client, until: Date.now() + DOCUMENT_CACHE_MS });
  return client;
}

export async function loadClient(id: string): Promise<McpClient | null> {
  const url = documentUrl(id);
  if (url) return documentClient(url);
  const { data, error } = await serviceDb().from("mcp_clients").select("id, name, redirect_uris").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { id: data.id, name: data.name, redirectUris: data.redirect_uris, host: null } : null;
}

const withoutPort = (uri: string) => { const url = new URL(uri); url.port = ""; return url.href; };

export function redirectMatches(client: McpClient, uri: string) {
  if (!allowedRedirect(uri)) return false;
  return client.redirectUris.some(registered => registered === uri
    || (isLoopback(new URL(uri).hostname) && isLoopback(new URL(registered).hostname) && withoutPort(registered) === withoutPort(uri)));
}

export async function registerClient(input: z.infer<typeof registrationSchema>): Promise<McpClient | null> {
  const db = serviceDb();
  const [clients, used] = await Promise.all([db.from("mcp_clients").select("id, created_at").limit(1000), db.from("mcp_connections").select("client_id").not("client_id", "is", null).is("revoked_at", null).limit(5000)]);
  if (clients.error || used.error) throw new Error((clients.error ?? used.error)?.message);
  const inUse = new Set(used.data.map(row => row.client_id));
  const stale = clients.data.filter(row => !inUse.has(row.id) && Date.parse(row.created_at) < Date.now() - UNUSED_CLIENT_MS).map(row => row.id);
  if (stale.length) {
    const removed = await db.from("mcp_clients").delete().in("id", stale);
    if (removed.error) throw new Error(removed.error.message);
  }
  if (clients.data.length - stale.length >= MAX_CLIENTS) return null;
  const id = `moneo-${crypto.randomUUID()}`;
  const { error } = await db.from("mcp_clients").insert({ id, name: input.client_name, redirect_uris: input.redirect_uris });
  if (error) throw new Error(error.message);
  return { id, name: input.client_name, redirectUris: input.redirect_uris, host: null };
}
