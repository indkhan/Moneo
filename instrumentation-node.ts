import { createRequire, flushCompileCache } from "node:module";
import path from "node:path";
import { appDir, isDesktopPreview, isDesktopRuntime } from "@/lib/env";
import { logInfo } from "@/lib/log";

type DesktopParent = { on(event: "message", listener: (message: { data: unknown }) => void): void; postMessage?(message: unknown): void };

export const DESKTOP_BACKEND_READY = "moneo:backend-ready";
const DESKTOP_WARM_HOME = "moneo:warm-home";
export const DESKTOP_FLUSH_CACHE = "moneo:flush-cache";
export const DESKTOP_CACHE_FLUSHED = "moneo:cache-flushed";
const firstRequestLoadsHomeNormally = () => undefined;

type BackendReady = { type?: unknown; startup?: { totalMs: number } };

export async function startNodeRuntime() {
  const startedAt = new Date();
  const { Agent, setGlobalDispatcher } = await import("undici");
  setGlobalDispatcher(new Agent({ keepAliveTimeout: 60_000, keepAliveMaxTimeout: 600_000 }));
  (process.report as NodeJS.ProcessReport & { excludeNetwork: boolean }).excludeNetwork = true;
  if (isDesktopPreview()) return;
  const desktop = (process as NodeJS.Process & { parentPort?: DesktopParent }).parentPort;
  if (!isDesktopRuntime() || !desktop) return startBackgroundWork();
  let released = false;
  desktop.on("message", message => {
    const ready = message.data as BackendReady | null;
    if (ready?.type === DESKTOP_WARM_HOME) {
      try { createRequire(import.meta.url)(/*turbopackIgnore: true*/ path.join(appDir(), ".next-desktop", "server", "app", "page.js")); } catch { firstRequestLoadsHomeNormally(); }
      return;
    }
    if (ready?.type === DESKTOP_FLUSH_CACHE) {
      flushCompileCache();
      desktop.postMessage?.({ type: DESKTOP_CACHE_FLUSHED });
      return;
    }
    if (released || ready?.type !== DESKTOP_BACKEND_READY) return;
    released = true;
    if (ready.startup) logInfo("server", "desktop.started", `Moneo started in ${(ready.startup.totalMs / 1000).toFixed(1)} seconds`, ready.startup);
    keepCompiledCode();
    startBackgroundWork(startedAt).catch((error: unknown) => console.error("Background jobs did not start; they start with the next launch", error));
  });
}

function keepCompiledCode() {
  for (const seconds of [3, 30, 120]) setTimeout(flushCompileCache, seconds * 1000).unref();
}

async function startBackgroundWork(requestsServedSince?: Date) {
  const { getWorld } = await import("workflow/runtime");
  await getWorld().start?.();
  if (requestsServedSince) {
    const { resumeRunsCreatedBefore } = await import("@/lib/workflow-recovery");
    await resumeRunsCreatedBefore(getWorld(), requestsServedSince);
  }
  const { startScheduler } = await import("@/lib/scheduler");
  startScheduler();
  const { startBankReturnListener } = await import("@/lib/bank/return-listener");
  startBankReturnListener();
}
