import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { tool } from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { agentFile, jsonIn, antigravityAccount, antigravityEnv, antigravityModel, forgetAntigravityAccount, modelsFrom, promptText, readableAgyError, runSettings, serverNamesFrom, setAntigravityConnected, statusFrom } from "./antigravity";

type Fake = { args: string[]; options: SpawnOptions; stdin: string; child: ChildProcess & EventEmitter };
const runs: Fake[] = [];

function fakeAgy(script: (run: Fake, emit: (event: object) => void, close: (code?: number) => void) => Promise<void> | void) {
  const closers: (() => void)[] = [];
  return vi.fn((command: string, args: string[], options: SpawnOptions) => {
    if (command === "taskkill") { closers.forEach(close => close()); return Object.assign(new EventEmitter(), { kill: vi.fn() }) as unknown as ChildProcess; }
    const stdout = new PassThrough(), stderr = new PassThrough(), stdin = new PassThrough();
    const child = Object.assign(new EventEmitter(), { stdout, stderr, stdin, pid: 4242, exitCode: null as number | null, kill: vi.fn(() => { close(143); return true; }) }) as unknown as ChildProcess & EventEmitter;
    const run: Fake = { args, options, stdin: "", child };
    runs.push(run);
    let closed = false;
    const close = (code = 0) => { if (closed) return; closed = true; stdout.end(); setImmediate(() => child.emit("close", code)); };
    closers.push(() => close(1));
    const emit = (event: object) => stdout.write(`${JSON.stringify(event)}\n`);
    stdin.on("data", chunk => { run.stdin += String(chunk); });
    const start = () => void Promise.resolve(script(run, emit, close)).catch(error => { stderr.write(String(error)); close(1); });
    if ((options.stdio as string[] | undefined)?.[0] === "ignore") setImmediate(start); else stdin.on("finish", start);
    return child;
  });
}

async function parts(stream: ReadableStream<LanguageModelV4StreamPart>) {
  const all: LanguageModelV4StreamPart[] = [];
  const reader = stream.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) all.push(next.value);
  return all;
}

const prompt = [{ role: "system" as const, content: "You are Moneo." }, { role: "user" as const, content: [{ type: "text" as const, text: "What is my balance?" }] }];
const usage = { input_tokens: 120, output_tokens: 40, thinking_tokens: 10, cache_read_tokens: 20 };

beforeEach(() => { vi.stubEnv("MONEO_AGY_PATH", process.execPath); vi.stubEnv("GEMINI_API_KEY", "paid-key"); });
afterEach(() => { runs.length = 0; vi.unstubAllEnvs(); forgetAntigravityAccount(); });

it("never hands agy a route that bills a Gemini key or a cloud project", () => {
  expect(antigravityEnv({ PATH: "/bin", GEMINI_API_KEY: "k", GOOGLE_API_KEY: "k", GOOGLE_APPLICATION_CREDENTIALS: "/c.json", GOOGLE_CLOUD_PROJECT: "p", AGY_ADC_AUTH: "true", HOME: "/h" }))
    .toEqual({ PATH: "/bin", HOME: "/h" });
});

it("counts only a Google sign-in as the owner's plan and reads agy's model list", () => {
  expect(statusFrom(0, "Signed in as owner@example.com (Google OAuth).")).toEqual({ signedIn: true, email: "owner@example.com", problem: null });
  expect(statusFrom(0, "Signed in as key (Gemini API key).").signedIn).toBe(false);
  expect(statusFrom(1, "Not signed in")).toEqual({ signedIn: false, email: null, problem: null });
  expect(modelsFrom("Fetching available models...\ngemini-4-neon-low\tGemini Neon (Low)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n")).toEqual(["gemini-4-neon-low", "claude-opus-5-5-low"]);
});

it("refuses to run when it cannot tell which MCP servers the owner has", () => {
  expect(serverNamesFrom("No MCP servers configured.")).toEqual([]);
  expect(() => serverNamesFrom("")).toThrow("won't run Antigravity");
  expect(() => serverNamesFrom("  \n")).toThrow("won't run Antigravity");
  expect(() => serverNamesFrom("my server  stdio")).toThrow("won't run Antigravity");
  expect(() => serverNamesFrom("github  stdio\nmy server")).toThrow("won't run Antigravity");
  expect(serverNamesFrom("github\tstdio\nnotes: http\n- files (stdio)\nsolo")).toEqual(["github", "notes", "files", "solo"]);
  expect(serverNamesFrom("github  stdio  enabled\n- notes (http)\n")).toEqual(["github", "notes"]);
  expect(() => serverNamesFrom("???\n")).toThrow("won't run Antigravity");
});

it("allows only Moneo's own tools and denies agy's shell, files, web and the owner's MCP servers", () => {
  expect(runSettings(true, ["github", "moneo"])).toEqual({ toolPermission: "request-review", permissions: {
    allow: ["mcp(moneo/*)"], deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "mcp(github/*)"] } });
  expect(runSettings(false, []).permissions).toEqual({ allow: [], deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "mcp(*)"] });
  expect(agentFile("Be Moneo.")).toMatch(/^---\nname: moneo\n[\s\S]*tools: \[\]\nexcludeDefaultComponents: true\n[\s\S]*---\nBe Moneo.\n$/);
});

it("turns a conversation into one message and refuses photos", () => {
  expect(promptText(prompt)).toEqual({ system: "You are Moneo.", text: "What is my balance?" });
  const history = promptText([...prompt, { role: "assistant", content: [{ type: "text", text: "EUR 10" }] }, { role: "user", content: [{ type: "text", text: "And yesterday?" }] }]);
  expect(history.text).toBe("Earlier in this conversation:\n\nOwner:\nWhat is my balance?\n\nMoneo:\nEUR 10\n\nThe owner's new message:\nAnd yesterday?");
  expect(() => promptText([{ role: "user", content: [{ type: "file", mediaType: "image/png", data: { type: "data", data: new Uint8Array([1]) } }] }] as never)).toThrow("text only");
});

it("runs agy as a locked-down Moneo agent whose only tools are Moneo's, served over a private MCP server", async () => {
  let dir = "", agent = "", seen: unknown = null, refused = 0;
  const balance = tool({ description: "Balance", inputSchema: z.object({ account: z.string() }).strict(), execute: async ({ account }) => { seen = account; return { balance: 12n } } });
  const spawn = fakeAgy(async (run, emit, close) => {
    dir = String(run.options.cwd);
    agent = await readFile(path.join(dir, ".agents", "agents", "moneo", "agent.md"), "utf8");
    const { mcpServers } = JSON.parse(await readFile(path.join(dir, ".agents", "mcp_config.json"), "utf8")) as { mcpServers: { moneo: { serverUrl: string; headers: Record<string, string> } } };
    const post = (body: object, auth = true) => fetch(mcpServers.moneo.serverUrl, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...auth ? mcpServers.moneo.headers : {} }, body: JSON.stringify(body) });
    refused = (await post({ jsonrpc: "2.0", id: 0, method: "tools/list" }, false)).status;
    await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-agy", version: "1" } } });
    const reply = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "accounts_balance", arguments: { account: "Giro" } } })).text();
    const called = JSON.parse(reply.match(/^data: (.*)$/m)?.[1] ?? reply) as { result: { content: { text: string }[] } };
    emit({ event: "init", init: { tools: [] } });
    emit({ event: "step_update", step_update: { step_index: 1, state: "DONE", step_type: "tool", tool_name: "call_mcp_tool", tool_info: { name: "call_mcp_tool", parameters: { ServerName: "moneo", ToolName: "accounts_balance", Arguments: { account: "Giro" } }, output: called.result.content[0].text } } });
    emit({ event: "step_update", step_update: { step_index: 2, state: "ACTIVE", step_type: "agent_response", text_delta: "You have " } });
    emit({ event: "step_update", step_update: { step_index: 2, state: "DONE", step_type: "agent_response", text_delta: "EUR 0.12." } });
    emit({ event: "result", result: { status: "SUCCESS", response: "You have EUR 0.12.", usage } });
    close();
  });
  const model = antigravityModel("antigravity:gemini-4-neon-low", { accounts_balance: balance }, { spawnProcess: spawn, ownerServers: async () => ["github"] });
  const { stream } = await model.doStream({ prompt } as never);
  const all = await parts(stream);
  const run = runs[0];
  expect(run.args).toEqual(expect.arrayContaining(["--agent", "moneo", "--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands", "--model", "gemini-4-neon-low"]));
  expect(JSON.parse(run.args[run.args.indexOf("--settings") + 1])).toEqual(runSettings(true, ["github"]));
  expect(run.options.env?.GEMINI_API_KEY).toBeUndefined();
  expect(JSON.parse(run.stdin)).toEqual({ event: "user", message: { content: "What is my balance?" } });
  expect(agent).toContain("excludeDefaultComponents: true");
  expect(agent).toContain("You are Moneo.");
  expect(refused).toBe(401);
  expect(seen).toBe("Giro");
  expect(all.filter(part => part.type === "text-delta").map(part => part.delta).join("")).toBe("You have EUR 0.12.");
  expect(all.find(part => part.type === "tool-result")).toMatchObject({ toolName: "accounts_balance", result: '{"balance":"12"}', isError: false });
  expect(all.find(part => part.type === "finish")).toMatchObject({ usage: { inputTokens: { total: 120, cacheRead: 20, noCache: 100 }, outputTokens: { total: 40, reasoning: 10, text: 30 } } });
  expect(existsSync(dir)).toBe(false);
});

it("asks agy for structured output and returns it as the answer", async () => {
  const spawn = fakeAgy((_run, emit, close) => { emit({ event: "result", result: { status: "SUCCESS", response: "", structured_output: { title: "Rent" }, usage } }); close(); });
  const schema = { type: "object", properties: { title: { type: "string" } } };
  const result = await antigravityModel("antigravity", {}, { spawnProcess: spawn }).doGenerate({ prompt, responseFormat: { type: "json", schema } } as never);
  expect(runs[0].args).toEqual(expect.arrayContaining(["--json-schema", JSON.stringify(schema)]));
  expect(runs[0].args).not.toContain("--model");
  expect(JSON.parse(runs[0].args[runs[0].args.indexOf("--settings") + 1]).permissions.deny).toContain("mcp(*)");
  expect(result.content.at(-1)).toEqual({ type: "text", text: '{"title":"Rent"}' });
});

it("finds the first whole JSON object in agy's reply", () => {
  const deep = '{"a":{"b":{"c":{"d":{"e":1}}}}}';
  expect(jsonIn(deep)).toBe(deep);
  expect(jsonIn(`Here: ${deep} done`)).toBe(deep);
  expect(jsonIn('{"title":"Pay {rent} \\"now\\" }","vague":false}')).toBe('{"title":"Pay {rent} \\"now\\" }","vague":false}');
  expect(jsonIn('{"title": "Rent", "vague": false}\n{"title": "Rent", "vague": false}')).toBe('{"title": "Rent", "vague": false}');
  expect(jsonIn('Here you go:\n```json\n{"title":"Rent","vague":false}\n```\nHope that helps {smile}')).toBe('{"title":"Rent","vague":false}');
  expect(jsonIn("no json")).toBe("no json");
});

it("says plainly when agy is signed out, out of quota or stops", async () => {
  const signedOut = fakeAgy((_run, emit, close) => { emit({ event: "result", result: { status: "ERROR", error: "authentication required" } }); close(1); });
  await expect(antigravityModel("antigravity", {}, { spawnProcess: signedOut }).doGenerate({ prompt } as never)).rejects.toThrow("Antigravity is signed out");
  expect(readableAgyError("RESOURCE_EXHAUSTED: quota")).toContain("quota is used up");
  const crashed = fakeAgy((_run, _emit, close) => close(2));
  await expect(antigravityModel("antigravity", {}, { spawnProcess: crashed }).doGenerate({ prompt } as never)).rejects.toThrow("Antigravity failed");
});

it("stops agy when the owner cancels", async () => {
  const controller = new AbortController();
  const spawn = fakeAgy((_run, emit) => { emit({ event: "step_update", step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "Thinking" } }); setTimeout(() => controller.abort(), 10); });
  const { stream } = await antigravityModel("antigravity", {}, { spawnProcess: spawn }).doStream({ prompt, abortSignal: controller.signal } as never);
  const all = await parts(stream);
  expect(all.at(-1)?.type).toBe("error");
  expect(spawn.mock.calls.some(call => call[0] === "taskkill" && call[1].includes("4242")) || vi.mocked(runs[0].child.kill).mock.calls.length > 0).toBe(true);
});

it("shows agy as missing, or signed out, without starting a run", async () => {
  vi.stubEnv("MONEO_DATA_DIR", await mkdtemp(path.join(tmpdir(), "moneo-agy-test-")));
  await setAntigravityConnected(true);
  vi.stubEnv("MONEO_AGY_PATH", path.join(tmpdir(), "no-such-agy.exe"));
  expect(await antigravityAccount()).toMatchObject({ installed: false, signedIn: false });
  forgetAntigravityAccount();
  vi.stubEnv("MONEO_AGY_PATH", process.execPath);
  const spawn = fakeAgy((run, _emit, close) => { (run.child.stdout as PassThrough).write("Not signed in\n"); close(1); });
  expect(await antigravityAccount(spawn)).toMatchObject({ installed: true, signedIn: false, models: [] });
  expect(runs[0].args).toEqual(["login", "--status"]);
});
