import { spawn } from "node:child_process";
import { createWriteStream, realpathSync, type WriteStream } from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";

export const exe = process.platform === "win32" ? ".exe" : "";

export function platformKey() {
  const keys: Record<string, string> = { "win32-x64": "win-x64", "darwin-arm64": "mac-arm64", "darwin-x64": "mac-x64", "linux-x64": "linux-x64" };
  const key = keys[`${process.platform}-${process.arch}`];
  if (!key) throw new Error(`Moneo Desktop has no native backend for ${process.platform}-${process.arch}`);
  return key;
}

export async function openLog(logs: string, name: string): Promise<WriteStream> {
  await fs.mkdir(logs, { recursive: true });
  const file = path.join(logs, `${name}.log`);
  const stat = await fs.stat(file).catch(() => undefined);
  if (stat && stat.size > 10 * 1024 * 1024) await fs.rename(file, `${file}.1`);
  return createWriteStream(file, { flags: "a" });
}

export function runProgram(file: string, args: string[], options: { env?: NodeJS.ProcessEnv; cwd?: string; timeoutMs?: number; log?: WriteStream; waitForClose?: boolean; input?: string } = {}) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(file, args, { env: options.env ?? process.env, cwd: options.cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    child.stdin.end(options.input ?? "");
    let output = "";
    const collect = (chunk: Buffer) => { output += chunk.toString(); options.log?.write(chunk); };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const timer = options.timeoutMs ? setTimeout(() => { child.kill(); reject(new Error(`${path.basename(file)} timed out after ${options.timeoutMs} ms\n${output}`)); }, options.timeoutMs) : undefined;
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once(options.waitForClose ? "close" : "exit", code => { clearTimeout(timer); resolve({ code, output }); });
  });
}

export async function mustRun(file: string, args: string[], options: Parameters<typeof runProgram>[2] = {}) {
  const result = await runProgram(file, args, options);
  if (result.code !== 0) throw new Error(`${path.basename(file)} ${args[0] ?? ""} failed (exit ${result.code}):\n${result.output.trim()}`);
  return result.output;
}

export async function copyFolder(from: string, to: string, parallel = 16) {
  const files: string[] = [];
  const walk = async (relative: string): Promise<void> => {
    const [, entries] = await Promise.all([
      fs.mkdir(path.join(to, relative), { recursive: true }),
      fs.readdir(path.join(from, relative), { withFileTypes: true }),
    ]);
    const dirs: string[] = [];
    for (const entry of entries) {
      const child = path.join(relative, entry.name);
      if (entry.isDirectory()) dirs.push(child);
      else files.push(child);
    }
    if (dirs.length) await Promise.all(dirs.map(walk));
  };
  await walk("");
  let next = 0;
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (next < files.length) {
      const file = files[next++]!;
      await fs.copyFile(path.join(from, file), path.join(to, file));
    }
  }));
}

export function portIsFree(port: number) {
  return new Promise<boolean>(resolve => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

type HeldPort = { port: number; release(): Promise<void> };

function holdExactPort(port: number) {
  return new Promise<HeldPort>((resolve, reject) => {
    const server = net.createServer(socket => socket.destroy());
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      server.unref();
      resolve({
        port: (server.address() as net.AddressInfo).port,
        release: () => new Promise(done => { server.close(() => done()); }),
      });
    });
  });
}

export function holdPort(preferred: number) {
  return holdExactPort(preferred).catch(() => holdExactPort(0));
}

export async function preferredPort(port: number) {
  return (await portIsFree(port)) ? port : freePort();
}

export function isAlive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

export type ProcessInfo = { exe?: string; commandLine?: string };

export async function processInfo(pids: number[]): Promise<Map<number, ProcessInfo>> {
  const result = new Map<number, ProcessInfo>();
  const alive = [...new Set(pids)].filter(pid => Number.isInteger(pid) && pid > 0 && isAlive(pid));
  if (!alive.length) return result;
  if (process.platform === "win32") {
    const filter = alive.map(pid => `ProcessId=${pid}`).join(" OR ");
    const { output } = await runProgram("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`], { timeoutMs: 30_000 });
    const parsed = output.trim() ? JSON.parse(output) : [];
    for (const row of Array.isArray(parsed) ? parsed : [parsed])
      result.set(row.ProcessId, { exe: row.ExecutablePath ?? undefined, commandLine: row.CommandLine ?? undefined });
    return result;
  }
  for (const pid of alive) {
    if (process.platform === "linux") {
      const exe = await fs.readlink(`/proc/${pid}/exe`).catch(() => undefined);
      const commandLine = await fs.readFile(`/proc/${pid}/cmdline`, "utf8").then(text => text.split(String.fromCharCode(0)).join(" ")).catch(() => undefined);
      result.set(pid, { exe, commandLine });
    } else {
      const exe = (await runProgram("ps", ["-p", String(pid), "-o", "comm="])).output.trim() || undefined;
      const commandLine = (await runProgram("ps", ["-p", String(pid), "-o", "args="])).output.trim() || undefined;
      result.set(pid, { exe, commandLine });
    }
  }
  return result;
}

const comparable = (file: string) => {
  let resolved = path.resolve(file);
  try { resolved = realpathSync.native(resolved); } catch {}
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};

export function isInside(file: string | undefined, dir: string) {
  if (!file) return false;
  const relative = path.relative(comparable(dir), comparable(file));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export const mentions = (commandLine: string | undefined, file: string) => {
  const normalize = (text: string) => (process.platform === "win32" ? text.toLowerCase() : text).replaceAll("\\", "/");
  return commandLine !== undefined && normalize(commandLine).includes(normalize(path.resolve(file)));
};
