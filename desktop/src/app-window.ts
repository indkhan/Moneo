import { app, BrowserWindow, dialog, nativeTheme, screen, session, shell, type WebContents, ipcMain, type IpcMainInvokeEvent, Menu, nativeImage, Tray } from "electron";
import { appendFileSync, existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { trustBankCertificate, log, readSettings, updateSettings, home, logsDir, setStartAtLogin, startsAtLogin } from "./next-server";
import { pathToFileURL } from "node:url";

const devToolsAllowed = () => !app.isPackaged || process.env.MONEO_DESKTOP_DEBUG === "1";
const iconPath = () => path.join(__dirname, "..", "icons", "icon.png");
let appPort = 0;
let reloadOnFocus = false;
export async function openExternal(url: string) {
  if (!isExternalAllowed(url, appPort)) { log("Blocked opening an address that is neither https nor Moneo"); return; }
  if (isBankConsent(url) && !readSettings().bankCertificateTrusted) await offerBankTrust();
  const testLog = process.env.MONEO_DESKTOP_OPEN_EXTERNAL_LOG;
  if (testLog) appendFileSync(testLog, `${url}\n`);
  else await shell.openExternal(url);
}
async function offerBankTrust() {
  if (process.env.MONEO_DESKTOP_OPEN_EXTERNAL_LOG) return;
  const { response } = await dialog.showMessageBox({
    type: "info", buttons: ["Continue", "Skip"], defaultId: 0, cancelId: 1, title: "Connect your bank",
    message: "Allow your bank to send you back to Moneo",
    detail: "After you approve access at your bank, it returns you to Moneo through a secure address on this computer. "
      + "Moneo made a certificate for that address that only this computer uses. Your computer will now ask once whether to trust it.",
  });
  if (response === 0 && await trustBankCertificate()) updateSettings({ bankCertificateTrusted: true });
}
export function lockDownSession() {
  const ours = (url: string | undefined) => Boolean(url && isAppUrl(url, appPort));
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const audioOnly = permission === "media" && "mediaTypes" in details && (details.mediaTypes ?? []).every(type => type === "audio");
    callback(ours(details.requestingUrl) && (audioOnly || permission === "clipboard-sanitized-write"));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) =>
    ours(origin) && (permission === "media" || permission === "clipboard-sanitized-write"));
  app.on("web-contents-created", (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => { void openExternal(url); return { action: "deny" }; });
    contents.on("will-attach-webview", event => event.preventDefault());
  });
}
function guardNavigation(contents: WebContents) {
  const leave = (event: Electron.Event, url: string) => {
    if (isAppUrl(url, appPort)) return;
    event.preventDefault();
    reloadOnFocus = true;
    void openExternal(url);
  };
  contents.on("will-navigate", event => leave(event, event.url));
  contents.on("will-redirect", event => { if (event.isMainFrame) leave(event, event.url); });
}
const isDark = (color: string) => {
  const [red = 0, green = 0, blue = 0] = color.match(/[\da-f]{2}/gi)?.map(part => parseInt(part, 16)) ?? [];
  return red * 0.3 + green * 0.59 + blue * 0.11 < 128;
};
const BAR_HEIGHT = 36, ROUNDING = 12;
const windowButtons = (background: string) => ({ color: background, symbolColor: isDark(background) ? "#ececee" : "#14161a", height: BAR_HEIGHT });
function lastFrame() {
  const { bounds, maximized } = readSettings().frame ?? {};
  const area = bounds && screen.getDisplayMatching(bounds).workArea;
  const onScreen = bounds && area && bounds.x < area.x + area.width - 80 && bounds.x + bounds.width > area.x + 80 && bounds.y >= area.y - 10 && bounds.y < area.y + area.height - 80;
  return { bounds: onScreen ? bounds : undefined, maximized: maximized === true };
}
export function createAppWindow(hooks: { onClose(event: Electron.Event): void; onSessionEnd(): void }) {
  const frame = lastFrame();
  const background = readSettings().background ?? (nativeTheme.shouldUseDarkColors ? "#0b0c0d" : "#eceef0");
  const window = new BrowserWindow({
    width: 1280, height: 860, ...frame.bounds, minWidth: 380, minHeight: 500, show: false, title: "Moneo", icon: iconPath(),
    backgroundColor: background, autoHideMenuBar: true, titleBarStyle: "hidden", titleBarOverlay: windowButtons(background),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, devTools: devToolsAllowed(), spellcheck: false },
  });
  if (frame.maximized) window.maximize();
  guardNavigation(window.webContents);
  window.webContents.on("did-change-theme-color", (_event, color) => {
    if (!color) return;
    window.setBackgroundColor(color);
    if (process.platform !== "darwin") window.setTitleBarOverlay(windowButtons(color));
    updateSettings({ background: color });
  });
  const rememberFrame = () => {
    const now = window.getNormalBounds(), { bounds } = frame;
    const untouched = bounds && (["x", "y", "width", "height"] as const).every(side => Math.abs(now[side] - bounds[side]) <= ROUNDING);
    updateSettings({ frame: { bounds: untouched ? bounds : now, maximized: window.isMaximized() } });
  };
  window.on("hide", rememberFrame);
  window.on("close", rememberFrame);
  window.on("close", hooks.onClose);
  window.on("session-end", hooks.onSessionEnd);
  window.on("blur", () => void rememberView(window));
  window.on("focus", () => {
    if (!reloadOnFocus) return;
    reloadOnFocus = false;
    window.webContents.reload();
  });
  return window;
}
export async function showStart(window: BrowserWindow, firstRun: boolean) {
  await window.loadFile(path.join(__dirname, "..", "setup", "start.html"), { hash: firstRun ? "new" : "" });
  if (!firstRun) await showLastView(window);
  window.show();
}
export const setAppPort = (port: number) => { appPort = port; };
export async function showReturn(window: BrowserWindow, returnPath: string) {
  reloadOnFocus = false;
  if (window.isMinimized()) window.restore();
  window.show();
  window.setAlwaysOnTop(true);
  window.focus();
  window.setAlwaysOnTop(false);
  await window.loadURL(`http://localhost:${appPort}${returnPath}`).catch(error => log(`Returning to ${returnPath}: ${error instanceof Error ? error.message : error}`));
}

const file = () => path.join(home(), "last-view.png");
const AT_THE_TOP = "scrollY === 0 && !document.querySelector('dialog[open], [role=dialog]')";
const shape = (window: BrowserWindow) => {
  const [width = 0, height = 0] = window.getContentSize();
  return { width, height, scale: screen.getDisplayMatching(window.getBounds()).scaleFactor };
};
const VIEW_ROUNDING = 12;
export async function rememberView(window: BrowserWindow) {
  try {
    const { protocol, pathname } = new URL(window.webContents.getURL());
    if (protocol !== "http:" || pathname !== "/" || !window.isVisible() || window.isMinimized()) return;
    if (!await window.webContents.executeJavaScript(AT_THE_TOP)) return;
    const picture = await window.webContents.capturePage();
    if (picture.isEmpty()) return;
    writeFileSync(`${file()}.new`, picture.toPNG(), { mode: 0o600 });
    renameSync(`${file()}.new`, file());
    updateSettings({ view: shape(window) });
  } catch (error) { log(`Remembering the last view: ${error instanceof Error ? error.message : error}`); }
}
export const forgetView = () => rmSync(file(), { force: true });
async function showLastView(window: BrowserWindow) {
  const { view } = readSettings(), now = shape(window);
  if (!view || !existsSync(file()) || view.scale !== now.scale || Math.abs(view.width - now.width) > VIEW_ROUNDING || Math.abs(view.height - now.height) > VIEW_ROUNDING) return;
  const source = JSON.stringify(pathToFileURL(file()).href);
  await window.webContents.executeJavaScript(`(async () => { const view = new Image(); view.alt = ""; view.className = "view"; view.width = ${view.width}; view.src = ${source}; await view.decode(); document.querySelector("main").replaceWith(view); })()`)
    .catch(error => log(`Showing the last view: ${error instanceof Error ? error.message : error}`));
}

const LOOPBACK = new Set(["localhost", "127.0.0.1"]);
function parse(url: string) {
  try { return new URL(url); } catch { return null; }
}
export function isAppUrl(url: string, port: number) {
  const parsed = parse(url);
  return parsed?.protocol === "http:" && LOOPBACK.has(parsed.hostname) && parsed.port === String(port);
}
export function isExternalAllowed(url: string, port: number) {
  return parse(url)?.protocol === "https:" || isAppUrl(url, port);
}
function isBankConsent(url: string) {
  const host = parse(url)?.hostname ?? "";
  return host === "enablebanking.com" || host.endsWith(".enablebanking.com");
}

export type SetupState = {
  phase: "failed" | "restoring";
  version: string;
  error?: { summary: string; detail?: string };
};
const page = () => path.join(__dirname, "..", "setup", "index.html");
let window: BrowserWindow | undefined;
let state: SetupState = { phase: "failed", version: "" };
export function showSetup(patch: Omit<SetupState, "version">) {
  state = { ...patch, version: state.version || app.getVersion() };
  if (window && !window.isDestroyed()) {
    window.webContents.send("setup:state", state);
    window.show();
    window.focus();
    return;
  }
  const created = window = new BrowserWindow({
    width: 520, height: 400, resizable: false, maximizable: false, show: false, title: "Moneo", icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, devTools: devToolsAllowed(),
    },
  });
  created.webContents.on("will-navigate", event => event.preventDefault());
  created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  created.once("ready-to-show", () => created.show());
  void created.loadFile(page());
}
export const focusSetup = () => showSetup(state);
export function closeSetup() {
  if (window && !window.isDestroyed()) window.destroy();
  window = undefined;
}
export function registerSetupIpc(actions: { retry(): void; restore(): Promise<void>; quit(): void }) {
  const fromSetup = (event: IpcMainInvokeEvent) =>
    Boolean(window && event.sender === window.webContents && event.senderFrame?.url === pathToFileURL(page()).href);
  const handle = (channel: string, run: () => unknown) => ipcMain.handle(channel, async event => {
    if (!fromSetup(event)) throw new Error("Not allowed");
    return run();
  });
  handle("setup:state", () => state);
  handle("setup:retry", () => actions.retry());
  handle("setup:open-logs", () => shell.openPath(logsDir()));
  handle("setup:restore", () => actions.restore());
  handle("setup:quit", () => actions.quit());
}

export type TrayActions = {
  open(): void;
  openInBrowser(): void;
  backUp(): void;
  openBackups(): void;
  restore(): void;
  quit(): void;
};
let tray: Tray | undefined;
export function createTray(actions: TrayActions) {
  const size = process.platform === "darwin" ? 18 : 16;
  tray = new Tray(nativeImage.createFromPath(iconPath()).resize({ width: size, height: size }));
  tray.setToolTip(`Moneo ${app.getVersion()}`);
  const build = () => Menu.buildFromTemplate([
    { label: "Open Moneo", click: actions.open },
    { label: "Open in browser", click: actions.openInBrowser },
    { type: "separator" },
    { label: "Back up now", click: actions.backUp },
    { label: "Open backups folder", click: actions.openBackups },
    { label: "Restore from backup…", click: actions.restore },
    { type: "separator" },
    {
      label: "Start Moneo when I sign in", type: "checkbox", checked: startsAtLogin(),
      click: item => {
        setStartAtLogin(item.checked);
        tray?.setContextMenu(build());
      },
    },
    { type: "separator" },
    { label: "Quit Moneo", click: actions.quit },
  ]);
  tray.setContextMenu(build());
  if (process.platform !== "darwin") tray.on("click", actions.open);
  return tray;
}
