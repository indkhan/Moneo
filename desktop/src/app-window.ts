import { app, BrowserWindow, dialog, nativeTheme, screen, session, shell, type WebContents } from "electron";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { trustBankCertificate } from "./certificate";
import { rememberView, showLastView } from "./last-view";
import { isAppUrl, isBankConsent, isExternalAllowed } from "./navigation";
import { log, readSettings, updateSettings } from "./paths";

export const devToolsAllowed = () => !app.isPackaged || process.env.MONEO_DESKTOP_DEBUG === "1";
export const iconPath = () => path.join(__dirname, "..", "icons", "icon.png");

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
