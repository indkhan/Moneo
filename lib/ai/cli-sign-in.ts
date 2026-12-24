import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";

export type SpawnProcess = (command: string, args: string[], options: SpawnOptions) => ChildProcess;
export type SignInState = { running: boolean; url: string | null; error: string | null };
type Running = { process: ChildProcess; url: string | null; output: string; done: boolean; error: string | null };

export function cliSignIn(key: string, text: { name: string; url: RegExp; code: RegExp; onExit: () => void }) {
  const store = globalThis as typeof globalThis & Record<string, Running | undefined>;
  const state = (): SignInState => {
    const current = store[key];
    return current ? { running: !current.done, url: current.url, error: current.error } : { running: false, url: null, error: null };
  };
  const cancel = () => {
    const current = store[key];
    if (current && !current.done) current.process.kill();
    delete store[key];
  };
  const start = async (command: string, args: string[], options: SpawnOptions, spawnProcess: SpawnProcess = spawn) => {
    cancel();
    const child = spawnProcess(/*turbopackIgnore: true*/ command, args, { ...options, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const running: Running = { process: child, url: null, output: "", done: false, error: null };
    store[key] = running;
    const read = (chunk: Buffer) => {
      running.output = (running.output + chunk.toString()).slice(-4000);
      running.url ??= running.output.match(text.url)?.[0] ?? null;
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.on("error", () => { running.done = true; running.error = `${text.name} could not start. Try again.`; });
    child.on("exit", code => {
      running.done = true;
      if (code !== 0 && code !== null && !running.error) running.error = `${text.name} sign-in did not finish. Try again.`;
      text.onExit();
    });
    setTimeout(() => { if (store[key] === running) cancel(); }, 15 * 60_000).unref();
    for (let waited = 0; waited < 10_000 && !running.url && !running.done; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
    return state();
  };
  const submit = (code: string) => {
    const current = store[key];
    const value = code.trim();
    if (!current || current.done || !current.process.stdin) throw new SignInError("The sign-in expired. Start it again.");
    if (!text.code.test(value)) throw new SignInError(`That doesn't look like a ${text.name} sign-in code.`);
    current.process.stdin.write(`${value}\n`);
  };
  return { state, start, submit, cancel };
}

export class SignInError extends Error {}
