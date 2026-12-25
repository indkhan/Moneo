import { spawn as spawnChild, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4Prompt, LanguageModelV4StreamPart, LanguageModelV4Usage } from "@ai-sdk/provider";
import type { ToolSet } from "ai";
import { agyPath, childProcessEnv, dataDir, executableDirs } from "@/lib/env";
import { cliSignIn, SignInError, type SpawnProcess } from "./cli-sign-in";
import { agyModelOf, ANTIGRAVITY_PROVIDER } from "./antigravity-ids";
import { checkedTools } from "./local-agent";

export const ANTIGRAVITY_INSTALL_URL = "https://antigravity.google/docs/cli/";

const EXECUTABLE_TTL_MS = 60_000;

function agyExecutable(): string | null {
  const configured = agyPath();
  if (cache.moneoAgyExecutable && cache.moneoAgyExecutable.configured === configured && Date.now() - cache.moneoAgyExecutable.at < EXECUTABLE_TTL_MS) {
    return cache.moneoAgyExecutable.value;
  }
  let found: string | null = null;
  if (configured) {
    found = existsSync(/*turbopackIgnore: true*/ configured) ? configured : null;
  } else {
    const name = process.platform === "win32" ? "agy.exe" : "agy";
    for (const dir of [...executableDirs(), path.join(homedir(), ".local", "bin")]) {
      const file = path.join(dir, name);
      if (existsSync(/*turbopackIgnore: true*/ file)) { found = file; break; }
    }
  }
  cache.moneoAgyExecutable = { at: Date.now(), configured, value: found };
  return found;
}

const PAID_ROUTES = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_API_KEY", "GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "AGY_ADC_AUTH"];
export function antigravityEnv(env: Record<string, string | undefined> = childProcessEnv()) {
  return { ...env, ...Object.fromEntries(PAID_ROUTES.map(key => [key, undefined])) } as NodeJS.ProcessEnv;
}

function launch(spawnProcess: SpawnProcess, executable: string, args: string[], options: Parameters<SpawnProcess>[2]) {
  const script = /\.m?js$/.test(executable);
  return spawnProcess(/*turbopackIgnore: true*/ script ? process.execPath : executable, script ? [executable, ...args] : args, { env: antigravityEnv(), windowsHide: true, ...options });
}

function collect(child: ChildProcess, timeoutMs: number) {
  return new Promise<{ code: number | null; stdout: string }>(resolve => {
    let stdout = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.on("error", () => { clearTimeout(timer); resolve({ code: null, stdout }); });
    child.on("close", code => { clearTimeout(timer); resolve({ code, stdout }); });
  });
}

export type AntigravityAccount = { installed: boolean; signedIn: boolean; email: string | null; models: string[]; problem: string | null };
const NOT_INSTALLED: AntigravityAccount = { installed: false, signedIn: false, email: null, models: [], problem: null };

export function statusFrom(code: number | null, output: string): Pick<AntigravityAccount, "signedIn" | "email" | "problem"> {
  if (code !== 0) return { signedIn: false, email: null, problem: code === null ? "Antigravity did not answer. Try again." : null };
  const match = output.match(/Signed in as (\S+) \(([^)]+)\)/);
  if (match && !/google/i.test(match[2])) return { signedIn: false, email: null, problem: "agy is signed in with a key, not your Antigravity plan. Sign in with Google to use your plan." };
  return { signedIn: true, email: match?.[1] ?? null, problem: null };
}

export const modelsFrom = (output: string) => output.split(/\r?\n/).flatMap(line => line.match(/^([a-z0-9][\w.-]*)\t/i)?.[1] ?? []);

const cache = globalThis as typeof globalThis & { moneoAntigravityAccount?: { at: number; value: Promise<AntigravityAccount> }; moneoAgyExecutable?: { at: number; configured: string | undefined; value: string | null } };
const connectionFile = () => path.join(dataDir(), "antigravity-connected");

export async function setAntigravityConnected(connected: boolean) {
  await mkdir(path.dirname(connectionFile()), { recursive: true });
  await writeFile(connectionFile(), connected ? "true" : "false", { mode: 0o600 });
}

export async function antigravityAccount(spawnProcess: SpawnProcess = spawnChild): Promise<AntigravityAccount> {
  const connected = await readFile(connectionFile(), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "false";
    throw error;
  });
  if (connected !== "true") return { ...NOT_INSTALLED, installed: Boolean(agyExecutable()) };
  return availableAntigravityAccount(spawnProcess);
}

export function availableAntigravityAccount(spawnProcess: SpawnProcess = spawnChild): Promise<AntigravityAccount> {
  if (cache.moneoAntigravityAccount && Date.now() - cache.moneoAntigravityAccount.at < 30_000) return cache.moneoAntigravityAccount.value;
  const executable = agyExecutable();
  const value = executable ? (async () => {
    const status = await collect(launch(spawnProcess, executable, ["login", "--status"], { stdio: ["ignore", "pipe", "pipe"] }), 20_000);
    const account = statusFrom(status.code, status.stdout);
    if (!account.signedIn) return { ...account, installed: true, models: [] };
    const models = await collect(launch(spawnProcess, executable, ["models"], { stdio: ["ignore", "pipe", "pipe"] }), 30_000);
    return { ...account, installed: true, models: models.code === 0 ? modelsFrom(models.stdout) : [] };
  })() : Promise.resolve(NOT_INSTALLED);
  cache.moneoAntigravityAccount = { at: Date.now(), value };
  return value;
}
export const forgetAntigravityAccount = () => { delete cache.moneoAntigravityAccount; delete cache.moneoAgyExecutable; };

const antigravityLogin = cliSignIn("moneoAntigravitySignIn", { name: "Antigravity", url: /https:\/\/\S+/, code: /^[\w/#.-]{10,500}$/, onExit: () => forgetAntigravityAccount() });
export const antigravitySignInState = antigravityLogin.state;
export const submitAntigravityCode = antigravityLogin.submit;
export const cancelAntigravitySignIn = antigravityLogin.cancel;

export async function startAntigravitySignIn(spawnProcess: SpawnProcess = spawnChild) {
  const executable = agyExecutable();
  if (!executable) throw new SignInError("Antigravity isn't installed on this computer.");
  const script = /\.m?js$/.test(executable);
  return antigravityLogin.start(script ? process.execPath : executable, [...script ? [executable] : [], "login", "--no-browser"], { env: antigravityEnv() }, spawnProcess);
}

const DENIED = ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)"];
const OWN_SERVER = "moneo";

const UNREADABLE_SERVERS = "Moneo could not read agy's MCP server list, so it won't run Antigravity. Try again.";
export const serverNamesFrom = (output: string) => {
  const lines = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length === 1 && /^No MCP servers configured\.?$/i.test(lines[0])) return [];
  if (!lines.length) throw new Error(UNREADABLE_SERVERS);
  return [...new Set(lines.map(line => {
    const name = line.match(/^(?:[-*•]\s+)?([\w.-]+)(?:$|\t|\s{2,}|:\s|\s+\()/)?.[1];
    if (!name) throw new Error(UNREADABLE_SERVERS);
    return name;
  }))];
};

export function runSettings(ownTools: boolean, ownerServers: string[]) {
  return { toolPermission: "request-review", permissions: {
    allow: ownTools ? [`mcp(${OWN_SERVER}/*)`] : [],
    deny: [...DENIED, ...ownTools ? ownerServers.filter(name => name !== OWN_SERVER).map(name => `mcp(${name}/*)`) : ["mcp(*)"]],
  } };
}

export function agentFile(system: string) {
  return `---
name: moneo
description: Moneo, the owner's personal finance assistant
tools: []
excludeDefaultComponents: true
mainAgent: true
subagent: false
commandExecutionPolicy: off
---
${system || "You are Moneo, the owner's personal finance assistant."}
`;
}

const parses = (text: string) => { try { JSON.parse(text); return true; } catch { return false; } };
function topLevelObjects(text: string) {
  const found: string[] = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inString) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') inString = false; continue; }
    if (char === '"' && depth > 0) inString = true;
    else if (char === "{") { if (depth++ === 0) start = index; }
    else if (char === "}" && depth > 0 && --depth === 0) found.push(text.slice(start, index + 1));
  }
  return found;
}
export const jsonIn = (response: string) => topLevelObjects(response).find(parses) ?? response;
const osTempCleanerRemovesLeftovers = () => undefined;
const plain = (value: unknown) => JSON.stringify(value ?? null, (_key, item) => typeof item === "bigint" ? item.toString() : item);

async function moneoServer(tools: ToolSet, signal: AbortSignal | undefined) {
  const token = randomBytes(24).toString("base64url");
  const checked = checkedTools(tools);
  const [{ createMcpHandler, fromJsonSchema, McpServer }, { asSchema }] = await Promise.all([import("@modelcontextprotocol/server"), import("ai")]);
  const definitions = await Promise.all(Object.entries(checked).map(async ([name, definition]) => ({ name, definition, schema: await asSchema(definition.inputSchema).jsonSchema })));
  const build = () => {
    const server = new McpServer({ name: OWN_SERVER, version: "1.0.0" });
    for (const { name, definition, schema } of definitions) {
      server.registerTool(name, { description: typeof definition.description === "string" ? definition.description : undefined, inputSchema: fromJsonSchema(schema as Parameters<typeof fromJsonSchema>[0]) }, async input => {
        try {
          const output = await definition.execute!(input, { toolCallId: randomUUID(), messages: [], abortSignal: signal, context: {} } as unknown as Parameters<NonNullable<typeof definition.execute>>[1]);
          return { content: [{ type: "text" as const, text: plain(output) }] };
        } catch (error) {
          return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : "The tool failed" }] };
        }
      });
    }
    return server;
  };
  const handler = createMcpHandler(build, { responseMode: "json" });
  const serve = async (request: IncomingMessage, response: ServerResponse) => {
    if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const headers = new Headers(Object.entries(request.headers).flatMap(([key, value]) => typeof value === "string" ? [[key, value] as [string, string]] : []));
    const answer = await handler.fetch(new Request(`http://127.0.0.1${request.url ?? "/"}`, { method: request.method, headers,
      body: request.method === "POST" ? Buffer.concat(chunks) : undefined }));
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(Buffer.from(await answer.arrayBuffer()));
  };
  const http: Server = createServer((request, response) => void serve(request, response).catch(() => { if (!response.headersSent) response.writeHead(500); response.end(); }));
  await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;
  return { config: { mcpServers: { [OWN_SERVER]: { serverUrl: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }, close: () => new Promise<void>(resolve => http.close(() => resolve())) };
}

const decode = (data: unknown) => typeof data === "string" ? Buffer.from(data, "base64").toString("utf8") : data instanceof Uint8Array ? Buffer.from(data).toString("utf8") : null;

export function promptText(prompt: LanguageModelV4Prompt) {
  const system = prompt.flatMap(message => message.role === "system" ? [message.content] : []).join("\n\n");
  const turns = prompt.flatMap(message => {
    if (message.role === "system") return [];
    if (message.role === "tool") return [];
    const parts = message.content.flatMap(part => {
      if (part.type === "text") return [part.text];
      if (part.type === "tool-call") return [`[used ${part.toolName}]`];
      if (part.type === "file") {
        const text = /^(text\/|application\/json)/.test(part.mediaType) ? decode((part.data as { data?: unknown }).data ?? part.data) : null;
        if (text === null) throw new Error("Antigravity in Moneo reads text only. Pick another AI under Settings → AI for photos.");
        return [text];
      }
      return [];
    });
    return parts.length ? [{ role: message.role, text: parts.join("\n") }] : [];
  });
  const last = turns.at(-1);
  if (turns.length <= 1) return { system, text: last?.text ?? "" };
  const earlier = turns.slice(0, -1).map(turn => `${turn.role === "user" ? "Owner" : "Moneo"}:\n${turn.text}`).join("\n\n");
  return { system, text: `Earlier in this conversation:\n\n${earlier}\n\nThe owner's new message:\n${last!.text}` };
}

export function readableAgyError(message: string) {
  if (/auth|sign.?in|log.?in|credential|unauthenticated/i.test(message)) return "Antigravity is signed out. Sign in again under Settings → AI.";
  if (/quota|exhaust|rate.?limit|429|too many/i.test(message)) return "Your Antigravity quota is used up for now. Try again later, or pick another AI under Settings → AI.";
  if (/invalid model/i.test(message)) return "Antigravity doesn't offer this model. Pick another under Settings → AI.";
  return `Antigravity failed: ${message.slice(0, 200)}`;
}

type AgyUsage = { input_tokens?: number; output_tokens?: number; thinking_tokens?: number; cache_read_tokens?: number };
const usageOf = (usage: AgyUsage | undefined): LanguageModelV4Usage => {
  const input = usage?.input_tokens, output = usage?.output_tokens, thinking = usage?.thinking_tokens ?? 0, cached = usage?.cache_read_tokens ?? 0;
  return { inputTokens: { total: input, noCache: input === undefined ? undefined : input - cached, cacheRead: cached, cacheWrite: undefined },
    outputTokens: { total: output, text: output === undefined ? undefined : Math.max(0, output - thinking), reasoning: thinking } };
};

type AgyEvent = { event?: string; step_update?: { step_index?: number; state?: string; step_type?: string; text_delta?: string; tool_info?: { name?: string; parameters?: { ServerName?: string; ToolName?: string; Arguments?: unknown }; output?: unknown; error?: { message?: string } } };
  result?: { status?: string; response?: string; error?: string; usage?: AgyUsage; structured_output?: unknown } };

function killTree(child: ChildProcess, spawnProcess: SpawnProcess) {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") spawnProcess("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
  else child.kill("SIGTERM");
}

export type AntigravityOptions = { spawnProcess?: SpawnProcess; ownerServers?: () => Promise<string[]> };

async function ownerServerNames(spawnProcess: SpawnProcess, executable: string) {
  const listed = await collect(launch(spawnProcess, executable, ["mcp", "list"], { stdio: ["ignore", "pipe", "pipe"] }), 20_000);
  if (listed.code !== 0) throw new Error("Moneo could not read agy's MCP server list, so it won't run Antigravity. Try again.");
  return serverNamesFrom(listed.stdout);
}

function run(modelId: string, tools: ToolSet, options: LanguageModelV4CallOptions, settings: AntigravityOptions): ReadableStream<LanguageModelV4StreamPart> {
  const spawnProcess = settings.spawnProcess ?? spawnChild;
  let cleanup = async () => {};
  let child: ChildProcess | undefined;
  return new ReadableStream<LanguageModelV4StreamPart>({
    start: async controller => {
      const executable = agyExecutable();
      if (!executable) { controller.enqueue({ type: "error", error: new Error("Antigravity isn't installed on this computer. Install it, or pick another AI under Settings → AI.") }); controller.close(); return; }
      let dir: string | undefined, server: Awaited<ReturnType<typeof moneoServer>> | undefined;
      cleanup = async () => { await server?.close(); if (dir) await rm(dir, { recursive: true, force: true }); };
      try {
        const { system, text } = promptText(options.prompt);
        const ownTools = Object.keys(tools).length > 0;
        const ownerServers = ownTools ? await (settings.ownerServers ?? (() => ownerServerNames(spawnProcess, executable)))() : [];
        dir = await mkdtemp(path.join(tmpdir(), "moneo-agy-"));
        await mkdir(path.join(dir, ".agents", "agents", "moneo"), { recursive: true });
        await writeFile(path.join(dir, ".agents", "agents", "moneo", "agent.md"), agentFile(system), { mode: 0o600 });
        if (ownTools) {
          server = await moneoServer(tools, options.abortSignal);
          await writeFile(path.join(dir, ".agents", "mcp_config.json"), JSON.stringify(server.config), { mode: 0o600 });
        }
        const agyModel = agyModelOf(modelId);
        const schema = options.responseFormat?.type === "json" ? options.responseFormat.schema : undefined;
        const args = ["-p", "", "--input-format", "stream-json", "--output-format", "stream-json", "--agent", "moneo", "--disable-slash-commands",
          "--settings", JSON.stringify(runSettings(ownTools, ownerServers)), ...agyModel ? ["--model", agyModel] : [], ...schema ? ["--json-schema", JSON.stringify(schema)] : []];
        child = launch(spawnProcess, executable, args, { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
        const running = child;
        if (options.abortSignal?.aborted) killTree(running, spawnProcess);
        options.abortSignal?.addEventListener("abort", () => killTree(running, spawnProcess), { once: true });
        let stderr = "";
        running.stderr?.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-2000); });
        const exited = new Promise<number | null>(resolve => { running.on("close", code => resolve(code)); running.on("error", () => resolve(null)); });
        running.stdin?.end(`${JSON.stringify({ event: "user", message: { content: schema ? `${text}\n\nReply with only one JSON object that matches this JSON schema, and nothing else:\n${JSON.stringify(schema)}` : text } })}\n`);
        controller.enqueue({ type: "stream-start", warnings: [] });
        let textId: string | null = null, finished = false;
        const endText = () => { if (textId) controller.enqueue({ type: "text-end", id: textId }); textId = null; };
        for await (const line of createInterface({ input: running.stdout! })) {
          let event: AgyEvent;
          try { event = JSON.parse(line) as AgyEvent; } catch { continue; }
          const step = event.step_update;
          if (step?.step_type === "agent_response" && step.text_delta && !schema) {
            if (!textId) { textId = `text-${step.step_index ?? 0}`; controller.enqueue({ type: "text-start", id: textId }); }
            controller.enqueue({ type: "text-delta", id: textId, delta: step.text_delta });
          } else if (step?.step_type === "tool" && (step.state === "DONE" || step.state === "ERROR") && step.tool_info?.parameters?.ServerName === OWN_SERVER && step.tool_info.parameters.ToolName) {
            endText();
            const toolCallId = `agy-${step.step_index ?? randomUUID()}`, toolName = step.tool_info.parameters.ToolName;
            controller.enqueue({ type: "tool-call", toolCallId, toolName, input: plain(step.tool_info.parameters.Arguments ?? {}), providerExecuted: true, dynamic: true });
            controller.enqueue({ type: "tool-result", toolCallId, toolName, result: (step.tool_info.error?.message ?? step.tool_info.output ?? null) as never, isError: step.state === "ERROR", dynamic: true });
          } else if (event.event === "result" && event.result) {
            endText();
            const result = event.result;
            if (result.status !== "SUCCESS") throw new Error(readableAgyError(result.error ?? result.status ?? "no answer"));
            if (schema) {
              const id = "json";
              controller.enqueue({ type: "text-start", id });
              controller.enqueue({ type: "text-delta", id, delta: result.structured_output === undefined ? jsonIn(result.response ?? "") : plain(result.structured_output) });
              controller.enqueue({ type: "text-end", id });
            }
            controller.enqueue({ type: "finish", usage: usageOf(result.usage), finishReason: { unified: "stop", raw: result.status } });
            finished = true;
          }
        }
        const code = await exited;
        if (options.abortSignal?.aborted) throw options.abortSignal.reason ?? new Error("Request canceled");
        if (!finished) throw new Error(readableAgyError(stderr.trim() || `agy stopped (${code ?? "no exit code"})`));
      } catch (error) {
        controller.enqueue({ type: "error", error });
      } finally {
        await cleanup().catch(osTempCleanerRemovesLeftovers);
        controller.close();
      }
    },
    cancel: async () => { if (child) killTree(child, spawnProcess); await cleanup().catch(osTempCleanerRemovesLeftovers); },
  });
}

export function antigravityModel(modelId: string, tools: ToolSet = {}, settings: AntigravityOptions = {}): LanguageModelV4 {
  return {
    specificationVersion: "v4", provider: ANTIGRAVITY_PROVIDER, modelId, supportedUrls: {},
    doStream: async options => ({ stream: run(modelId, tools, options, settings) }),
    doGenerate: async options => {
      const reader = run(modelId, tools, options, settings).getReader();
      let text = "", usage: LanguageModelV4Usage = usageOf(undefined);
      const content: Awaited<ReturnType<LanguageModelV4["doGenerate"]>>["content"] = [];
      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        const part = next.value;
        if (part.type === "text-delta") text += part.delta;
        else if (part.type === "tool-call" || part.type === "tool-result") content.push(part);
        else if (part.type === "finish") usage = part.usage;
        else if (part.type === "error") throw part.error;
      }
      return { content: [...content, { type: "text", text }], finishReason: { unified: "stop", raw: "SUCCESS" }, usage, warnings: [] };
    },
  };
}
