import { utilityProcess, type UtilityProcess } from "electron";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { home, log, logsDir } from "./paths";

const HOST_VARS = ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData", "LANG", "LC_ALL", "TZ"];

export type NextServerOptions = { appDir: string; port: number; env: Record<string, string> };

const READY_TIMEOUT = 90_000;
const BACKEND_READY = "moneo:backend-ready";
const SERVER_READY = "moneo:server-ready";
const WARM_HOME = "moneo:warm-home";
const FLUSH_CACHE = "moneo:flush-cache";
const CACHE_FLUSHED = "moneo:cache-flushed";

export type StartupTimes = { totalMs: number; homeMs: number; serverMs: number; closedCleanly: boolean; steps: Record<string, number> };

export class NextServer {
  private child?: UtilityProcess;
  private stopping = false;
  private restarts = 0;
  private restartTimer?: NodeJS.Timeout;
  private output = createWriteStream(path.join(logsDir(), "next.log"), { flags: "a" });
  private recent: string[] = [];
  private backendReady = false;
  readyMs = 0;

  constructor(private options: NextServerOptions, private onDown: (error: Error) => void) {}

  get url() { return `http://localhost:${this.options.port}`; }
  get pid() { return this.child?.pid; }

  async start() {
    this.stopping = false;
    const startedAt = Date.now();
    const child = this.spawn();
    await this.waitReady(child);
    if (this.backendReady) child.postMessage({ type: BACKEND_READY });
    child.once("exit", code => {
      if (this.stopping || this.child !== child) return;
      log(`Next server exited with ${code}`);
      if (Date.now() - startedAt > 60_000) this.restarts = 0;
      this.scheduleRestart();
    });
  }

  markBackendReady(startup: StartupTimes) {
    this.backendReady = true;
    this.child?.postMessage({ type: BACKEND_READY, startup });
  }

  warmHome() {
    this.child?.postMessage({ type: WARM_HOME });
  }

  private spawn() {
    const host = Object.fromEntries(HOST_VARS.flatMap(name => process.env[name] ? [[name, process.env[name]!]] : []));
    const env = {
      ...host,
      ...this.options.env,
      PORT: String(this.options.port),
      HOSTNAME: "127.0.0.1",
      NEXT_PUBLIC_APP_URL: `http://localhost:${this.options.port}`,
      MONEO_DESKTOP: "1",
      MONEO_APP_DIR: this.options.appDir,
      WORKFLOW_LOCAL_RECOVER_ACTIVE_RUNS: "0",
      ...(process.env.MONEO_DESKTOP_PREVIEW === "1" ? { MONEO_DESKTOP_PREVIEW: "1" } : {}),
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      NODE_COMPILE_CACHE: path.join(home(), "compile-cache"),
    };
    const cwd = this.options.appDir.endsWith(".asar") ? path.dirname(this.options.appDir) : this.options.appDir;
    const child = utilityProcess.fork(path.join(this.options.appDir, "server.js"), [], {
      cwd, env, stdio: "pipe", serviceName: "Moneo server",
    });
    const record = (chunk: Buffer) => {
      this.output.write(chunk);
      this.recent.push(...chunk.toString().split(/\r?\n/).filter(Boolean));
      this.recent.splice(0, Math.max(0, this.recent.length - 20));
    };
    child.stdout?.on("data", record);
    child.stderr?.on("data", record);
    child.once("spawn", () => {
      log(`Next server process ${child.pid}`);
      if (this.stopping || this.child !== child) child.kill();
    });
    this.child = child;
    log(`Next server starting on port ${this.options.port}`);
    return child;
  }

  private async waitReady(child: UtilityProcess) {
    const started = Date.now();
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let pollTimer: NodeJS.Timeout | undefined;
      const done = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearTimeout(fallback);
        clearTimeout(pollTimer);
        child.off("message", onMessage);
        child.off("exit", onExit);
        if (error) reject(error); else resolve();
      };
      const onMessage = (message: { type?: unknown }) => { if (message?.type === SERVER_READY) done(); };
      const onExit = (code: number) => done(new Error(`The Moneo server stopped while starting (exit ${code}).\n${this.recent.slice(-8).join("\n")}`));
      const timeout = setTimeout(() => {
        child.kill();
        done(new Error(`The Moneo server did not answer within ${READY_TIMEOUT / 1000} seconds.\n${this.recent.slice(-8).join("\n")}`));
      }, READY_TIMEOUT);
      const poll = async () => {
        if (settled) return;
        try {
          const response = await fetch(`http://127.0.0.1:${this.options.port}/offline.html`, { signal: AbortSignal.timeout(5_000) });
          if (response.status < 500) { done(); return; }
        } catch {}
        if (!settled) pollTimer = setTimeout(() => void poll(), 25);
      };
      const fallback = setTimeout(() => void poll(), 2_000);
      child.on("message", onMessage);
      child.once("exit", onExit);
    });
    this.readyMs = Date.now() - started;
    log(`Next server is ready after ${this.readyMs} ms`);
  }

  private scheduleRestart() {
    const delay = Math.min(30_000, 1_000 * 2 ** this.restarts++);
    log(`Restarting the Next server in ${delay} ms`);
    this.restartTimer = setTimeout(() => {
      this.start().catch(error => {
        log(`Next server restart failed: ${error instanceof Error ? error.message : error}`);
        if (this.restarts >= 6) this.onDown(error instanceof Error ? error : new Error(String(error)));
        else this.scheduleRestart();
      });
    }, delay);
  }

  async stop() {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    const child = this.child;
    this.child = undefined;
    if (!child) return;
    if (child.pid) {
      await new Promise<void>(resolve => {
        const onMessage = (message: { type?: unknown }) => { if (message?.type === CACHE_FLUSHED) done(); };
        const done = () => { clearTimeout(wait); child.off("message", onMessage); resolve(); };
        const wait = setTimeout(done, 250);
        child.on("message", onMessage);
        try { child.postMessage({ type: FLUSH_CACHE }); } catch { done(); }
      });
    }
    await new Promise<void>(resolve => {
      const force = setTimeout(resolve, 10_000);
      child.once("exit", () => { clearTimeout(force); resolve(); });
      if (!child.kill() && !child.pid) { clearTimeout(force); resolve(); }
    });
    log("Next server stopped");
  }
}
