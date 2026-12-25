import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import type { ToolSet } from "ai";
import type { ClaudeCodeSettings, MessageInjector } from "ai-sdk-provider-claude-code";
import { z } from "zod";
import { childProcessEnv, dataDir } from "@/lib/env";
import { logError } from "@/lib/log";
import { CHAT_MAX_STEPS, checkedTools } from "./local-agent";
import { cliSignIn, SignInError, type SpawnProcess } from "./cli-sign-in";


const EXECUTABLE_TTL_MS = 60_000;

function claudeExecutable(): string | null {
  if (cache.moneoClaudeExecutable && Date.now() - cache.moneoClaudeExecutable.at < EXECUTABLE_TTL_MS) return cache.moneoClaudeExecutable.value;
  const require = createRequire(import.meta.url);
  const base = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
  const glibc = process.platform === "linux" && Boolean((process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined)?.header?.glibcVersionRuntime);
  let found: string | null = null;
  for (const name of process.platform === "linux" ? glibc ? [base, `${base}-musl`] : [`${base}-musl`, base] : [base]) {
    try {
      const resolved = require.resolve(/*turbopackIgnore: true*/ `${name}/claude${process.platform === "win32" ? ".exe" : ""}`);
      const unpacked = resolved.replace(`${path.sep}server.asar${path.sep}`, `${path.sep}server.asar.unpacked${path.sep}`);
      const file = unpacked !== resolved && existsSync(/*turbopackIgnore: true*/ unpacked) ? unpacked : resolved;
      if (existsSync(/*turbopackIgnore: true*/ file)) { found = file; break; }
    } catch { continue; }
  }
  cache.moneoClaudeExecutable = { at: Date.now(), value: found };
  return found;
}

const PAID_ROUTES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"];
export function claudeEnv(env: Record<string, string | undefined> = childProcessEnv()) {
  return { ...env, ...Object.fromEntries(PAID_ROUTES.map(key => [key, undefined])) } as NodeJS.ProcessEnv;
}

const statusSchema = z.object({ loggedIn: z.boolean(), authMethod: z.string().nullish(), email: z.string().nullish(), subscriptionType: z.string().nullish() });
export type ClaudeAccount = { installed: boolean; signedIn: boolean; email: string | null; plan: string | null; problem: string | null };

export function accountFrom(output: string): ClaudeAccount {
  const parsed = statusSchema.safeParse((() => { try { return JSON.parse(output); } catch { return null; } })());
  if (!parsed.success) return { installed: true, signedIn: false, email: null, plan: null, problem: "Claude Code's sign-in status could not be read." };
  const { loggedIn, authMethod, email, subscriptionType } = parsed.data;
  const plan = loggedIn && authMethod === "claude.ai";
  return { installed: true, signedIn: plan, email: plan ? email ?? null : null, plan: plan ? subscriptionType ?? null : null,
    problem: loggedIn && !plan ? "Claude Code is signed in with an API key or Console account, not a Claude plan. Sign in with Claude to use your plan." : null };
}

const cache = globalThis as typeof globalThis & { moneoClaudeAccount?: { at: number; value: Promise<ClaudeAccount> }; moneoClaudeExecutable?: { at: number; value: string | null } };
const connectionFile = () => path.join(dataDir(), "claude-connected");

export async function setClaudeConnected(connected: boolean) {
  await mkdir(path.dirname(connectionFile()), { recursive: true });
  await writeFile(connectionFile(), connected ? "true" : "false", { mode: 0o600 });
}

export async function claudeAccount(): Promise<ClaudeAccount> {
  const connected = await readFile(connectionFile(), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "false";
    throw error;
  });
  if (connected !== "true") {
    const installed = Boolean(claudeExecutable());
    return { installed, signedIn: false, email: null, plan: null, problem: installed ? null : "Claude Code is missing from this install. Run npm ci, then restart Moneo." };
  }
  return availableClaudeAccount();
}

export function availableClaudeAccount(): Promise<ClaudeAccount> {
  if (cache.moneoClaudeAccount && Date.now() - cache.moneoClaudeAccount.at < 30_000) return cache.moneoClaudeAccount.value;
  const executable = claudeExecutable();
  const value = executable ? new Promise<ClaudeAccount>(resolve => execFile(/*turbopackIgnore: true*/ executable, ["auth", "status", "--json"], { env: claudeEnv(), timeout: 20_000, windowsHide: true },
    (error, stdout) => resolve(stdout.trim() ? accountFrom(stdout) : { installed: true, signedIn: false, email: null, plan: null, problem: error ? "Claude Code did not answer. Try again." : null })))
    : Promise.resolve({ installed: false, signedIn: false, email: null, plan: null, problem: "Claude Code is missing from this install. Run npm ci, then restart Moneo." });
  cache.moneoClaudeAccount = { at: Date.now(), value };
  return value;
}
export const forgetClaudeAccount = () => { delete cache.moneoClaudeAccount; delete cache.moneoClaudeExecutable; };

const claudeLogin = cliSignIn("moneoClaudeSignIn", { name: "Claude", url: /https:\/\/\S+\/oauth\/authorize\?\S+/, code: /^[\w#.-]{10,500}$/, onExit: () => forgetClaudeAccount() });
export const claudeSignInState = claudeLogin.state;
export const submitClaudeCode = claudeLogin.submit;
export const cancelClaudeSignIn = claudeLogin.cancel;

export async function startClaudeSignIn(spawnProcess?: SpawnProcess) {
  const executable = claudeExecutable();
  if (!executable) throw new SignInError("Claude Code is missing from this install. Run npm ci, then restart Moneo.");
  return claudeLogin.start(executable, ["auth", "login", "--claudeai"], { env: claudeEnv() }, spawnProcess);
}

export type ClaudeSteering = { take: () => Promise<{ id: string; content: string }[]>; delivered: (steers: { id: string; content: string }[]) => void };
const STEER_POLL_MS = 1500;

function steerClaudeRun(injector: MessageInjector, steering: ClaudeSteering, pollMs = STEER_POLL_MS) {
  let ended = false, polling = false;
  const poll = async () => {
    if (ended || polling) return;
    polling = true;
    try {
      const taken = await steering.take();
      for (const steer of taken) {
        if (ended) break;
        injector.inject(steer.content, delivered => { if (delivered) steering.delivered([steer]); });
      }
    } catch (error) { logError("ai", "steering_claude_failed", "Steering Claude failed", error); }
    finally { polling = false; }
  };
  const timer = setInterval(() => void poll(), pollMs);
  timer.unref?.();
  return () => { ended = true; clearInterval(timer); injector.close(); };
}

export async function claudeModel(modelId: string, tools: ToolSet = {}, steering?: ClaudeSteering, overrides: Partial<ClaudeCodeSettings> = {}) {
  const { claudeCode, createAiSdkMcpServer } = await import("ai-sdk-provider-claude-code");
  const names = Object.keys(tools);
  const checked = checkedTools(tools);
  const settings: ClaudeCodeSettings = {
    pathToClaudeCodeExecutable: claudeExecutable() ?? undefined,
    env: claudeEnv(),
    tools: [], settingSources: [], strictMcpConfig: true, persistSession: false,
    maxTurns: CHAT_MAX_STEPS,
    ...(names.length ? { mcpServers: { moneo: createAiSdkMcpServer("moneo", checked) }, allowedTools: names.map(name => `mcp__moneo__${name}`) } : {}),
    ...overrides,
  };
  const base = claudeCode(modelId, settings);
  type Options = Parameters<typeof base.doStream>[0];
  const forCall = async (options: Options) => {
    const system = options.prompt.flatMap(message => message.role === "system" ? [message.content] : []).join("\n\n");
    const effort = (options.providerOptions?.openai as { reasoningEffort?: unknown } | undefined)?.reasoningEffort;
    let endSteering: (() => void) | undefined, finished = false;
    const model = claudeCode(modelId, { ...settings, ...(system ? { systemPrompt: system } : {}), ...(effort === "low" || effort === "medium" || effort === "high" ? { effort } : {}),
      ...(steering ? { streamingInput: "always" as const, onStreamStart: (injector: MessageInjector) => { if (finished) injector.close(); else endSteering = steerClaudeRun(injector, steering); } } : {}) });
    const end = () => { finished = true; endSteering?.(); };
    options.abortSignal?.addEventListener("abort", end, { once: true });
    return { model, end, options: { ...options, prompt: options.prompt.filter(message => message.role !== "system") } };
  };
  const steered = (stream: ReadableStream<unknown>, end: () => void) => {
    const reader = stream.getReader();
    return new ReadableStream({
      pull: async controller => { try { const next = await reader.read(); if (next.done) { end(); controller.close(); } else controller.enqueue(next.value); } catch (error) { end(); controller.error(error); } },
      cancel: reason => { end(); return reader.cancel(reason); },
    });
  };
  return Object.assign(Object.create(base) as typeof base, {
    doGenerate: async (options: Options) => { const call = await forCall(options); return call.model.doGenerate(call.options); },
    doStream: async (options: Options) => {
      const call = await forCall(options);
      try {
        const result = await call.model.doStream(call.options);
        return steering ? { ...result, stream: steered(result.stream, call.end) as typeof result.stream } : result;
      } catch (error) { call.end(); throw error; }
    },
  });
}
