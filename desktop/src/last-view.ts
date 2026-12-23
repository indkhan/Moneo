import { type BrowserWindow, screen } from "electron";
import { existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { home, log, readSettings, updateSettings } from "./paths";

const file = () => path.join(home(), "last-view.png");
const AT_THE_TOP = "scrollY === 0 && !document.querySelector('dialog[open], [role=dialog]')";

const shape = (window: BrowserWindow) => {
  const [width = 0, height = 0] = window.getContentSize();
  return { width, height, scale: screen.getDisplayMatching(window.getBounds()).scaleFactor };
};
const ROUNDING = 12;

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

export async function showLastView(window: BrowserWindow) {
  const { view } = readSettings(), now = shape(window);
  if (!view || !existsSync(file()) || view.scale !== now.scale || Math.abs(view.width - now.width) > ROUNDING || Math.abs(view.height - now.height) > ROUNDING) return;
  const source = JSON.stringify(pathToFileURL(file()).href);
  await window.webContents.executeJavaScript(`(async () => { const view = new Image(); view.alt = ""; view.className = "view"; view.width = ${view.width}; view.src = ${source}; await view.decode(); document.querySelector("main").replaceWith(view); })()`)
    .catch(error => log(`Showing the last view: ${error instanceof Error ? error.message : error}`));
}
