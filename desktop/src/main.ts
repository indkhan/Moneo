import { app, BrowserWindow, dialog, Notification, powerMonitor, shell } from "electron";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { backup, restore, startBackend, type BackendPaths, type RunningBackend } from "./backend";
import { createAppWindow, lockDownSession, openExternal, setAppPort, showReturn, showStart } from "./app-window";
import { startBridge } from "./next-server";
import { renderPage } from "./next-server";
import { ensureBankCertificate } from "./next-server";
import { NextServer } from "./next-server";
import { backupsDir, home, log, readSettings, resources, setupHome, updateSettings } from "./next-server";
import { choosePort } from "./next-server";
import { closeSetup, focusSetup, registerSetupIpc, showSetup } from "./app-window";
import { openedAtLogin, startAtLoginByDefault } from "./next-server";
import { createTray, type TrayActions } from "./app-window";
import { createUpdater } from "./next-server";

const debug = process.env.MONEO_DESKTOP_DEBUG === "1";
const DEBUG_SWITCHES = ["remote-debugging-port", "remote-debugging-pipe", "inspect", "inspect-brk", "inspect-port", "inspect-brk-node", "inspect-publish-uid"];

setupHome();
const refused = app.isPackaged && !debug ? DEBUG_SWITCHES.filter(name => app.commandLine.hasSwitch(name)) : [];
if (refused.length) {
  log(`Refusing to start with --${refused.join(", --")} (debugging switches need MONEO_DESKTOP_DEBUG=1)`);
  app.exit(1);
} else if (!app.requestSingleInstanceLock() || process.argv.includes("--quit")) {
  app.quit();
} else main();

function main() {
  const paths: BackendPaths = { resources: resources(), home: home() };
  const hidden = openedAtLogin();
  let backend: RunningBackend | undefined;
  let server: NextServer | undefined;
  let window: BrowserWindow | undefined;
  let booting: Promise<void> | undefined;
  let busy = false;
  let quitting = false;
  let failed = false;
  let port = 0;
  let backupTimer: NodeJS.Timeout | undefined;
  let backupStartTimer: NodeJS.Timeout | undefined;
  let readyTimer: NodeJS.Timeout | undefined;
  let bridge: Awaited<ReturnType<typeof startBridge>> | undefined;
  let relaunchPath: string | undefined;
  const updater = createUpdater({
    log: line => log(`Update: ${line}`),
    openExternal,
    relaunchAfterQuit: execPath => { relaunchPath = execPath; },
    feed: debug ? process.env.MONEO_DESKTOP_UPDATE_FEED : undefined,
  });

  const message = (error: unknown) => error instanceof Error ? error.message : String(error);

  function fail(summary: string, error: unknown) {
    failed = true;
    log(`${summary}: ${message(error)}`);
    const [first, ...rest] = message(error).split("\n");
    window?.hide();
    showSetup({ phase: "failed", error: { summary: `${summary}: ${first}`, detail: rest.join("\n") } });
  }

  async function stopServices() {
    clearTimeout(readyTimer);
    clearTimeout(backupStartTimer);
    clearInterval(backupTimer);
    await server?.stop().catch(error => log(`Stopping the server failed: ${message(error)}`));
    server = undefined;
    await backend?.stop().catch(error => log(`Stopping the backend failed: ${message(error)}`));
    backend = undefined;
  }

  function boot(reason: string) {
    booting ??= (async () => {
      log(`Starting services (${reason})`);
      const started = Date.now();
      failed = false;
      const startShown = !hidden || window ? openStart() : Promise.resolve();
      closeSetup();
      let aborted = false;
      try {
        const portPromise = choosePort().then(chosen => { port = chosen; setAppPort(chosen); return chosen; });
        const bridgePromise = bridge ? Promise.resolve(bridge) : startBridge({
          onReturn: async returnPath => {
            if (!window || booting || failed) throw new Error("The app window is not open");
            await showReturn(window, returnPath);
          },
          update: updater,
          render: request => renderPage(port, request),
        }).then(startedBridge => { bridge = startedBridge; return startedBridge; });
        let backendDone = false;
        let serverReady: Promise<void> | undefined;
        const running = await startBackend(paths, {
          appVersion: app.getVersion(),
          onEnv: env => {
            serverReady = Promise.all([startShown, portPromise, bridgePromise]).then(([, chosenPort, startedBridge]) => {
              if (aborted || quitting) return;
              const serverAsar = path.join(paths.resources, "server.asar");
              const appDir = existsSync(serverAsar) ? serverAsar : path.join(paths.resources, "app");
              server = new NextServer({ appDir, port: chosenPort, env: { ...env, MONEO_DESKTOP_BRIDGE: startedBridge.url, MONEO_DESKTOP_VERSION: app.getVersion() } }, error => fail("The Moneo server keeps stopping", error));
              return server.start().then(() => { if (!backendDone) server?.warmHome(); });
            });
            serverReady.catch(() => {});
          },
        });
        backendDone = true;
        backend = running;
        running.onExit((service, code) => {
          if (quitting || busy || backend !== running) return;
          fail(`A Moneo service stopped (${service})`, new Error(`It exited with code ${code}. Try again, or open the logs folder.`));
        });
        await Promise.all([serverReady, startShown]);
        if (quitting) return;
        const servicesMs = Date.now() - started;
        await showApp(!hidden || Boolean(window?.isVisible()));
        const totalMs = Date.now() - started;
        scheduleBackups();
        void ensureBankCertificate();
        const startup = { totalMs, homeMs: totalMs - servicesMs, serverMs: server?.readyMs ?? 0, ...running.startup };
        clearTimeout(readyTimer);
        readyTimer = setTimeout(() => { if (!quitting) server?.markBackendReady(startup); }, 2_500);
        readyTimer.unref();
      } catch (error) {
        aborted = true;
        await stopServices();
        fail("Moneo could not start", error);
      }
    })().finally(() => { booting = undefined; });
    return booting;
  }

  function appWindow() {
    return window ??= createAppWindow({
      onClose: event => {
        if (quitting) return;
        event.preventDefault();
        window?.hide();
        if (!readSettings().trayNoticeShown && Notification.isSupported()) {
          new Notification({ title: "Moneo is still running", body: "Background syncs and phone access keep working. Open Moneo or quit it from its icon in the tray." }).show();
          updateSettings({ trayNoticeShown: true });
        }
      },
      onSessionEnd: windowsEnds,
    });
  }

  function windowsEnds() {
    quitting = true;
    const started = Date.now();
    try { log(`Windows is shutting down; database ${backend?.stopBeforeWindowsEnds() ? "closed" : "not closed"} in ${Date.now() - started} ms`); }
    catch (error) { log(`Windows is shutting down; closing the database failed: ${message(error)}`); }
  }

  const openStart = () => showStart(appWindow(), !existsSync(path.join(paths.home, "config.json")));

  async function showApp(visible: boolean) {
    const window = appWindow();
    const started = Date.now();
    await window.loadURL(`http://localhost:${port}/`).catch(error => log(`First page load: ${message(error)}`));
    log(`Home loaded in ${Date.now() - started} ms`);
    if (visible) window.show();
  }

  function openWindow() {
    if (failed || busy) return focusSetup();
    if (!window) return void openStart();
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  function scheduleBackups() {
    const check = async () => {
      const last = Date.parse(readSettings().lastBackupAt ?? "");
      if (Number.isFinite(last) && Date.now() - last < 24 * 3_600_000) return;
      await backUp("daily", false);
    };
    clearTimeout(backupStartTimer);
    clearInterval(backupTimer);
    backupTimer = setInterval(check, 3_600_000);
    backupStartTimer = setTimeout(() => void check(), 120_000);
    backupStartTimer.unref();
  }

  async function backUp(reason: string, notify: boolean) {
    if (!backend) return null;
    try {
      const folder = await backup(paths, reason, { automatic: reason === "daily" });
      updateSettings({ lastBackupAt: new Date().toISOString() });
      log(`Backup (${reason}) written to ${folder}`);
      if (notify && Notification.isSupported()) new Notification({ title: "Moneo backed up", body: folder }).show();
      return folder;
    } catch (error) {
      log(`Backup (${reason}) failed: ${message(error)}`);
      if (notify) dialog.showErrorBox("Backup failed", message(error));
      return null;
    }
  }

  async function restoreBackup() {
    mkdirSync(backupsDir(), { recursive: true });
    const picked = await dialog.showOpenDialog({ title: "Restore Moneo from a backup", defaultPath: backupsDir(), properties: ["openDirectory"] });
    const folder = picked.filePaths[0];
    if (picked.canceled || !folder) return;
    const { response } = await dialog.showMessageBox({
      type: "warning", buttons: ["Restore", "Cancel"], defaultId: 1, cancelId: 1, title: "Restore from backup",
      message: `Restore Moneo from ${path.basename(folder)}?`,
      detail: "Your current data is replaced by this backup. Moneo backs up the current data first, so you can go back.",
    });
    if (response === 0) await restoreFrom(folder);
  }

  async function restoreFrom(folder: string) {
    busy = true;
    try {
      await booting;
      window?.hide();
      showSetup({ phase: "restoring" });
      await stopServices();
      await restore(paths, folder);
      log(`Restored from ${folder}`);
    } catch (error) {
      busy = false;
      fail("Restoring the backup failed", error);
      return;
    }
    busy = false;
    await boot("restored");
  }

  async function retry() {
    busy = true;
    await stopServices();
    busy = false;
    await boot("retry");
  }

  let quitPromise: Promise<void> | undefined;
  function quit() {
    quitPromise ??= (async () => {
      quitting = true;
      log("Quitting");
      window?.hide();
      closeSetup();
      if (booting) await Promise.race([booting, new Promise(resolve => setTimeout(resolve, 180_000))]);
      const force = setTimeout(() => { log("Shutdown took too long; exiting"); app.exit(0); }, 20_000);
      await stopServices();
      clearTimeout(force);
      log("Stopped");
      if (relaunchPath) app.relaunch({ execPath: relaunchPath });
      app.exit(0);
    })();
    return quitPromise;
  }

  const trayActions: TrayActions = {
    open: openWindow,
    openInBrowser: () => { if (port) void openExternal(`http://localhost:${port}/`); },
    backUp: () => void backUp("manual", true),
    openBackups: () => { mkdirSync(backupsDir(), { recursive: true }); void shell.openPath(backupsDir()); },
    restore: () => void restoreBackup(),
    quit: () => void quit(),
  };

  app.on("second-instance", (_event, argv) => {
    const hook = argv.find(arg => arg.startsWith("--debug-action="))?.slice("--debug-action=".length);
    if (hook && debug) void runHook(hook);
    else if (argv.includes("--quit")) void quit();
    else openWindow();
  });

  async function runHook(hook: string) {
    log(`Debug action ${hook}`);
    const [name, value] = hook.split(/=(.*)/s);
    if (name === "restore" && value) return restoreFrom(value);
    const action = trayActions[name as keyof typeof trayActions];
    if (action) action();
  }

  app.on("before-quit", event => { event.preventDefault(); void quit(); });
  app.on("window-all-closed", () => {});
  app.on("activate", openWindow);

  app.whenReady().then(() => {
    log(`Moneo ${app.getVersion()} starting (home ${paths.home})`);
    lockDownSession();
    registerSetupIpc({ retry: () => void retry(), restore: restoreBackup, quit: () => void quit() });
    startAtLoginByDefault();
    createTray(trayActions);
    powerMonitor.on("shutdown", (...args: unknown[]) => { (args[0] as Electron.Event | undefined)?.preventDefault(); void quit(); });
    void boot("launch");
  });
}
