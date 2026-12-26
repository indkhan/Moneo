import { utilityProcess, type UtilityProcess, app, BrowserWindow } from "electron";
import { createWriteStream, existsSync, mkdirSync, rmSync, writeFileSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { type AddressInfo, createServer } from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { autoUpdater } from "electron-updater";
import { z } from "zod";

const HOST_VARS = ["PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData", "LANG", "LC_ALL", "TZ"];
export type NextServerOptions = { appDir: string; port: number; env: Record<string, string> };
const READY_TIMEOUT = 90_000, BACKEND_READY = "moneo:backend-ready";
export class NextServer {
  private child?: UtilityProcess;
  private stopping = false;
  private restarts = 0;
  private restartTimer?: NodeJS.Timeout;
  private output = createWriteStream(path.join(logsDir(), "next.log"), { flags: "a" });
  private recent: string[] = [];
  private backendReady = false;
  constructor(private options: NextServerOptions, private onDown: (error: Error) => void) {}
  get url() { return `http://localhost:${this.options.port}`; }
  get pid() { return this.child?.pid; }
  async start() {
    this.stopping = false;
    const startedAt = Date.now(), child = this.spawn();
    await this.waitReady(child);
    if (this.backendReady) child.postMessage(BACKEND_READY);
    child.once("exit", code => {
      if (this.stopping || this.child !== child) return;
      log(`Next server exited with ${code}`);
      if (Date.now() - startedAt > 60_000) this.restarts = 0;
      this.scheduleRestart();
    });
  }
  markBackendReady() { this.backendReady = true; this.child?.postMessage(BACKEND_READY); }
  private spawn() {
    const host = Object.fromEntries(HOST_VARS.flatMap(name => process.env[name] ? [[name, process.env[name]!]] : []));
    const env = {
      ...host, ...this.options.env, PORT: String(this.options.port), HOSTNAME: "127.0.0.1", NEXT_PUBLIC_APP_URL: `http://localhost:${this.options.port}`,
      MONEO_DESKTOP: "1", WORKFLOW_LOCAL_RECOVER_ACTIVE_RUNS: "0", ...(process.env.MONEO_DESKTOP_PREVIEW === "1" ? { MONEO_DESKTOP_PREVIEW: "1" } : {}),
      NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", NODE_COMPILE_CACHE: path.join(home(), "compile-cache"),
    };
    const child = utilityProcess.fork(path.join(this.options.appDir, "server.js"), [], { cwd: this.options.appDir, env, stdio: "pipe", serviceName: "Moneo server" });
    const record = (chunk: Buffer) => { this.output.write(chunk); this.recent.push(...chunk.toString().split(/\r?\n/).filter(Boolean)); this.recent.splice(0, Math.max(0, this.recent.length - 20)); };
    child.stdout?.on("data", record); child.stderr?.on("data", record);
    child.once("spawn", () => log(`Next server process ${child.pid}`));
    this.child = child;
    log(`Next server starting on port ${this.options.port}`);
    return child;
  }
  private async waitReady(child: UtilityProcess) {
    let exited: number | null | undefined;
    child.once("exit", code => { exited = code; });
    const started = Date.now(), deadline = started + READY_TIMEOUT;
    while (Date.now() < deadline) {
      if (exited !== undefined) throw new Error(`The Moneo server stopped while starting (exit ${exited}).\n${this.recent.slice(-8).join("\n")}`);
      try { if ((await fetch(`http://127.0.0.1:${this.options.port}/offline.html`, { signal: AbortSignal.timeout(5_000) })).status < 500) { log(`Next server is ready after ${Date.now() - started} ms`); return; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    child.kill();
    throw new Error(`The Moneo server did not answer within ${READY_TIMEOUT / 1000} seconds.\n${this.recent.slice(-8).join("\n")}`);
  }
  private scheduleRestart() {
    const wait = Math.min(30_000, 1_000 * 2 ** this.restarts++);
    log(`Restarting the Next server in ${wait} ms`);
    this.restartTimer = setTimeout(() => {
      this.start().catch(error => {
        log(`Next server restart failed: ${error instanceof Error ? error.message : error}`);
        if (this.restarts >= 6) this.onDown(error instanceof Error ? error : new Error(String(error))); else this.scheduleRestart();
      });
    }, wait);
  }
  async stop() {
    this.stopping = true; clearTimeout(this.restartTimer);
    const child = this.child; this.child = undefined;
    if (!child?.pid) return;
    await new Promise<void>(resolve => { const force = setTimeout(resolve, 10_000); child.once("exit", () => { clearTimeout(force); resolve(); }); child.kill(); });
    log("Next server stopped");
  }
}

const RETURN_PATH = /^\/(money\/accounts\?(bank=(error|invalid)#connected|scalable=(connected|error|invalid)#scalable)|money\/arrivals\/bank\/[0-9a-f-]{36}|settings\?chatgpt=[A-Za-z0-9%._~-]{1,600}#ai-access)$/;
export type BridgeHandlers = { onReturn(path: string): Promise<void>; update: { status(): UpdateStatus; check(): Promise<UpdateStatus>; install(): Promise<UpdateStatus> }; render(request: RenderRequest): Promise<Rendered> };
async function readJson(req: http.IncomingMessage) {
  let text = "";
  for await (const chunk of req) { text += String(chunk); if (text.length > 32 * 1024) return null; }
  try { return JSON.parse(text) as unknown; } catch { return null; }
}
export async function startBridge(handlers: BridgeHandlers) {
  const token = randomUUID();
  const server = http.createServer(async (req, res) => {
    const json = (status: number, body?: unknown) => res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" }).end(body === undefined ? undefined : JSON.stringify(body));
    if (!req.url?.startsWith(`/${token}/`) || req.headers.origin) return json(403);
    const route = `${req.method} ${req.url.slice(token.length + 1)}`;
    try {
      if (route === "POST /return") { const p = req.headers["x-moneo-return"]; if (typeof p !== "string" || !RETURN_PATH.test(p)) return json(400); await handlers.onReturn(p); return json(204); }
      if (route === "GET /update") return json(200, handlers.update.status());
      if (route === "POST /update/check") return json(200, await handlers.update.check());
      if (route === "POST /update/install") return json(200, await handlers.update.install());
      if (route === "POST /render") { const request = renderRequest(await readJson(req)); return request ? json(200, await handlers.render(request)) : json(400); }
      return json(404);
    } catch { return json(503); }
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${token}`, close: () => { server.close(); server.closeAllConnections(); } };
}

const run = promisify(execFile);
const mkcert = () => path.join(resources(), "backend", platformKey(), process.platform === "win32" ? "mkcert.exe" : "mkcert");
const caRoot = () => path.join(home(), "mkcert");
const files = () => ({ key: path.join(dataDir(), "localhost-key.pem"), cert: path.join(dataDir(), "localhost.pem") });
const certEnv = (trustStores: string) => ({ ...process.env, CAROOT: caRoot(), TRUST_STORES: trustStores });
export async function ensureBankCertificate() {
  const { key, cert } = files();
  if (existsSync(key) && existsSync(cert)) return true;
  if (!existsSync(mkcert())) { log("mkcert is not bundled; bank connections cannot return to Moneo"); return false; }
  try {
    mkdirSync(dataDir(), { recursive: true }); mkdirSync(caRoot(), { recursive: true });
    await run(mkcert(), ["-cert-file", cert, "-key-file", key, "localhost", "127.0.0.1", "::1"], { env: certEnv("system"), timeout: 30_000, windowsHide: true });
    log("Bank return certificate created"); return true;
  } catch (error) { log(`Could not create the bank return certificate: ${error instanceof Error ? error.message : error}`); return false; }
}
export async function trustBankCertificate() {
  const rootCa = path.join(caRoot(), "rootCA.pem");
  if (!existsSync(rootCa)) return false;
  try {
    if (process.platform === "darwin") await run("/usr/bin/security", ["add-trusted-cert", "-r", "trustRoot", "-k", path.join(process.env.HOME ?? "", "Library", "Keychains", "login.keychain-db"), rootCa], { timeout: 120_000 });
    else await run(mkcert(), ["-install"], { env: certEnv(process.platform === "win32" ? "system" : "nss"), timeout: 120_000, windowsHide: true });
    log("Bank return certificate trusted"); return true;
  } catch (error) { log(`Could not trust the bank return certificate: ${error instanceof Error ? error.message : error}`); return false; }
}

const HIDDEN = "--hidden";
const linuxAutostartFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "autostart", "moneo.desktop");
export const startsAtLogin = () => process.platform === "linux" ? existsSync(linuxAutostartFile()) : app.getLoginItemSettings({ args: [HIDDEN] }).openAtLogin;
export function setStartAtLogin(on: boolean) {
  if (process.platform !== "linux") return app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN] });
  const file = linuxAutostartFile();
  if (!on) return rmSync(file, { force: true });
  mkdirSync(path.dirname(file), { recursive: true });
  const executable = process.env.APPIMAGE || process.execPath;
  writeFileSync(file, `[Desktop Entry]\nType=Application\nName=Moneo\nTryExec=${executable}\nExec="${executable}" ${HIDDEN}\nX-GNOME-Autostart-enabled=true\n`);
}
export function startAtLoginByDefault() {
  if (!app.isPackaged || customHome() || readSettings().startAtLoginDefaulted) return;
  setStartAtLogin(true); updateSettings({ startAtLoginDefaulted: true });
}
export const openedAtLogin = () => process.argv.includes(HIDDEN) || app.getLoginItemSettings().wasOpenedAtLogin === true;

export const resources = () => app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), ".build");
const customHome = () => process.env.MONEO_DESKTOP_HOME ? path.resolve(process.env.MONEO_DESKTOP_HOME) : undefined;
export function setupHome() {
  const dir = customHome() ?? app.getPath("userData");
  app.setPath("userData", dir); app.setPath("sessionData", path.join(dir, "chromium"));
  mkdirSync(path.join(dir, "logs"), { recursive: true }); app.setAppLogsPath(path.join(dir, "logs"));
  return dir;
}
export const home = () => app.getPath("userData");
export const logsDir = () => path.join(home(), "logs");
export const backupsDir = () => path.join(home(), "backups");
const dataDir = () => path.join(home(), "data");
const platformKey = () => `${process.platform === "win32" ? "win" : process.platform === "darwin" ? "mac" : "linux"}-${process.arch}`;
export function log(message: string, file = "main.log") {
  const line = `${new Date().toISOString()} ${message}\n`;
  try { appendFileSync(path.join(logsDir(), file), line); } catch {}
  if (!app.isPackaged) process.stdout.write(line);
}
export type ShellSettings = { port?: number; trayNoticeShown?: boolean; lastBackupAt?: string; bankCertificateTrusted?: boolean; startAtLoginDefaulted?: boolean; frame?: { bounds: Electron.Rectangle; maximized: boolean }; background?: string; view?: { width: number; height: number; scale: number } };
const settingsFile = () => path.join(home(), "shell.json");
export const readSettings = (): ShellSettings => { try { return existsSync(settingsFile()) ? JSON.parse(readFileSync(settingsFile(), "utf8")) as ShellSettings : {}; } catch { return {}; } };
export function updateSettings(patch: ShellSettings) {
  const next = { ...readSettings(), ...patch };
  writeFileSync(settingsFile(), JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}

const DEFAULT_PORT = 47300;
function listen(port: number) {
  return new Promise<number | null>(resolve => {
    const server = createServer();
    server.once("error", () => resolve(null));
    server.listen(port, "127.0.0.1", () => { const addr = server.address(); server.close(() => resolve(typeof addr === "object" && addr ? addr.port : null)); });
  });
}
export async function choosePort() {
  const saved = readSettings().port, wanted = saved ?? DEFAULT_PORT;
  if (await listen(wanted) === wanted) { if (!saved) updateSettings({ port: wanted }); return wanted; }
  const free = await listen(0);
  if (!free) throw new Error("No free local port for Moneo.");
  if (!saved) updateSettings({ port: free });
  log(`Port ${wanted} is busy; using ${free}${saved ? " for this run" : ""}.`);
  return free;
}

export type RenderRequest = { path: string; width: number; height: number; full: boolean; script: string };
export type Rendered = { png: string; result: unknown };
const DRAFT_PATH = /^\/ai\/library\/[0-9a-f-]{36}\/draft(-card)?\?[\w=&%.-]{1,300}$/;
function renderRequest(body: unknown): RenderRequest | null {
  if (!body || typeof body !== "object") return null;
  const { path, width, height, full, script } = body as Record<string, unknown>;
  const size = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 240 && value <= 2000;
  return typeof path === "string" && DRAFT_PATH.test(path) && size(width) && size(height) && typeof full === "boolean" && typeof script === "string" && script.length <= 20000
    ? { path, width: width as number, height: height as number, full, script } : null;
}

export async function renderPage(port: number, request: RenderRequest): Promise<Rendered> {
  const window = new BrowserWindow({ show: false, width: request.width, height: request.height, useContentSize: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    window.webContents.on("will-navigate", event => event.preventDefault());
    await window.loadURL(`http://localhost:${port}${request.path}`);
    await delay(900);
    const result: unknown = await window.webContents.executeJavaScript(request.script);
    let height = request.height;
    if (request.full) {
      height = Math.min(2400, Math.max(request.height, Number(await window.webContents.executeJavaScript("document.documentElement.scrollHeight")) || request.height));
      window.setContentSize(request.width, height);
      await delay(300);
    }
    return { png: (await window.webContents.capturePage({ x: 0, y: 0, width: request.width, height })).toPNG().toString("base64"), result };
  } finally { window.destroy(); }
}

export type UpdateStatus = { current: string; state: "idle" | "checking" | "current" | "available" | "downloading" | "downloaded" | "installing" | "error"; latest?: string; notes?: string; percent?: number; error?: string; installs: boolean };
const RELEASES = "https://github.com/indkhan/Moneo/releases";
const canInstall = () => process.platform === "win32" || (process.platform === "linux" && Boolean(process.env.APPIMAGE));
export function createUpdater(options: { log(line: string): void; openExternal(url: string): Promise<void>; relaunchAfterQuit(execPath: string): void; feed?: string }) {
  let status: UpdateStatus = { current: app.getVersion(), state: "idle", installs: canInstall() };
  let checking: Promise<UpdateStatus> | undefined;
  const set = (patch: Partial<UpdateStatus>) => (status = { ...status, ...patch });
  const failed = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    options.log(`Update failed: ${message}`);
    if (/No published versions/i.test(message)) return set({ state: "current", latest: undefined, error: undefined });
    if (/app-update\.yml/.test(message)) return set({ state: "error", error: "Updates work in the installed Moneo app." });
    return set({ state: "error", error: "Moneo could not reach its releases on GitHub, or the download failed. Check the internet connection and try again." });
  };
  autoUpdater.autoDownload = false; autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = { info: options.log, warn: options.log, error: options.log, debug: () => {} };
  if (options.feed) autoUpdater.setFeedURL({ provider: "generic", url: options.feed });
  autoUpdater.on("download-progress", progress => { if (status.state === "downloading") set({ percent: Math.floor(progress.percent) }); });
  autoUpdater.on("error", error => { if (status.state === "installing") failed(error); });

  function check() {
    if (status.state === "downloading" || status.state === "downloaded" || status.state === "installing") return Promise.resolve(status);
    return checking ??= (async () => {
      set({ state: "checking", error: undefined });
      let notes: string | undefined;
      try {
        if (!options.feed) {
          const response = await fetch("https://api.github.com/repos/indkhan/Moneo/releases?per_page=100", { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(15000) });
          if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
          const releases = z.array(z.object({ draft: z.boolean(), prerelease: z.boolean(), body: z.string().nullish(), assets: z.array(z.object({ name: z.string(), browser_download_url: z.url() })) })).parse(await response.json());
          const metadata = process.platform === "win32" ? "latest.yml" : process.platform === "darwin" ? "latest-mac.yml" : "latest-linux.yml";
          const asset = releases.filter(r => !r.draft && !r.prerelease).flatMap(r => r.assets.filter(a => a.name === metadata).map(a => ({ ...a, notes: r.body ?? undefined })))[0];
          if (!asset) return set({ state: "current", latest: undefined });
          notes = asset.notes;
          autoUpdater.setFeedURL({ provider: "generic", url: asset.browser_download_url.slice(0, asset.browser_download_url.lastIndexOf("/") + 1) });
        }
        const result = await autoUpdater.checkForUpdates();
        if (!result) return set({ state: "error", error: "Updates work in the installed Moneo app." });
        const { version: latest, releaseNotes: packaged } = result.updateInfo;
        return set({ state: result.isUpdateAvailable ? "available" : "current", latest, notes: notes ?? (typeof packaged === "string" ? packaged : undefined) });
      } catch (error) { return failed(error); }
    })().finally(() => { checking = undefined; });
  }
  async function install() {
    if (status.state === "downloaded") {
      set({ state: "installing" }); options.log(`Installing Moneo ${status.latest}`);
      setImmediate(() => { if (process.platform === "linux") { options.relaunchAfterQuit(process.env.APPIMAGE!); autoUpdater.quitAndInstall(true, false); } else autoUpdater.quitAndInstall(true, true); });
      return status;
    }
    if (status.state !== "available" || !status.latest) return status;
    if (!status.installs) { await options.openExternal(`${RELEASES}/tag/v${status.latest}`); return status; }
    set({ state: "downloading", percent: 0 });
    void autoUpdater.downloadUpdate().then(() => { set({ state: "downloaded", percent: 100 }); }, failed);
    return status;
  }
  return { status: () => status, check, install };
}
