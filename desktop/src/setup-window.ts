import { app, BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { devToolsAllowed, iconPath } from "./app-window";
import { logsDir } from "./paths";

export type SetupState = {
  phase: "failed" | "restoring";
  version: string;
  error?: { summary: string; detail?: string };
};

const page = () => path.join(__dirname, "..", "setup", "index.html");
let window: BrowserWindow | undefined;
let state: SetupState = { phase: "failed", version: app.getVersion() };

export function showSetup(patch: Omit<SetupState, "version">) {
  state = { ...patch, version: state.version };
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
