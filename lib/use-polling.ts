import { useEffect, useRef, useSyncExternalStore, useState, useCallback, useEffectEvent } from "react";

const taskReportsItsOwnFailure = () => undefined;
type PollTask = (signal: AbortSignal) => void | Promise<void>;
export function usePolling(task: PollTask, ms: number, active: boolean, options: { immediate?: boolean } = {}) {
  const latest = useRef(task);
  useEffect(() => { latest.current = task; });
  const { immediate = false } = options;
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    let running: AbortController | undefined;
    const run = () => {
      if (running) return;
      const controller = running = new AbortController();
      const release = () => { if (running === controller) running = undefined; };
      try {
        const result = latest.current(controller.signal);
        if (result) result.catch(taskReportsItsOwnFailure).finally(release); else release();
      } catch { release(); }
    };
    const stop = () => { clearInterval(timer); timer = undefined; running?.abort(); running = undefined; };
    const start = () => { if (!timer && !document.hidden) timer = setInterval(run, ms); };
    const onVisibility = () => { stop(); if (document.hidden) return; run(); start(); };
    if (immediate && !document.hidden) run();
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, [active, ms, immediate]);
}

const neverChanges = () => () => {};
export function useHydrated() {
  return useSyncExternalStore(neverChanges, () => true, () => false);
}

export function useNow(ms: number, active = true) {
  const [now, setNow] = useState(() => Date.now());
  usePolling(() => setNow(Date.now()), ms, active, { immediate: true });
  return now;
}

export function useTimeout(callback: () => void, delayMs: number | null, restartKey?: unknown) {
  const latest = useRef(callback);
  useEffect(() => { latest.current = callback; });
  useEffect(() => {
    if (delayMs === null) return;
    const timer = setTimeout(() => latest.current(), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs, restartKey]);
}
export function useDelay() {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const cancel = useCallback(() => clearTimeout(timer.current), []);
  useEffect(() => cancel, [cancel]);
  const after = useCallback((run: () => void, delayMs: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(run, delayMs);
  }, []);
  return [after, cancel] as const;
}

type Events = WindowEventMap & Pick<DocumentEventMap, "visibilitychange">;
type Options = { active?: boolean; capture?: boolean };
export function useWindowEvent<K extends keyof Events>(type: K, handler: (event: Events[K]) => void, { active = true, capture = false }: Options = {}) {
  const handle = useEffectEvent(handler);
  useEffect(() => {
    if (!active) return;
    const listen = (event: Events[K]) => handle(event);
    window.addEventListener(type, listen as EventListener, capture);
    return () => window.removeEventListener(type, listen as EventListener, capture);
  }, [type, active, capture]);
}
export function useAppEvent<Detail = undefined>(type: string, handler: (detail: Detail) => void) {
  const handle = useEffectEvent(handler);
  useEffect(() => {
    const listen = (event: Event) => handle((event as CustomEvent<Detail>).detail);
    window.addEventListener(type, listen);
    return () => window.removeEventListener(type, listen);
  }, [type]);
}

export function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-look"] });
  return () => observer.disconnect();
}
