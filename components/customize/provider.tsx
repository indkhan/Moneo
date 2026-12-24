"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Toast, type ToastMessage } from "@/components/ui/toast";
import { changeApp, putBackApp, restoreApp, type ActionResult } from "@/lib/customize/actions";
import { ownPageHref, STOCK_STATE, type Customization, type CustomizeState } from "@/lib/customize/document";
import { CUSTOMIZED_EVENT } from "@/lib/customize/event";
import type { Change } from "@/lib/customize/patch";
import { useDelay } from "@/lib/use-timeout";
import { useAppEvent, useWindowEvent } from "@/lib/use-window-event";

export type Panel = "look" | "add" | "menu" | "history";
export type Pointed = { page: string; section: string; label: string };
type ChangeOptions = { still?: boolean; say?: string; then?: (document: Customization) => void };
export type Customize = {
  document: Customization; safe: boolean; problems: string[]; version: number; editing: boolean; pointed: Pointed | null; notes: string[];
  panel: Panel | null; openPanel: (panel: Panel | null) => void; setEditing: (on: boolean) => void; point: (at: Pointed | null) => void;
  change: (changes: Change[], options?: ChangeOptions) => void; draft: (changes: Change[] | null) => void; settle: () => void;
  undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; restore: (version: number) => void; adopt: (state: CustomizeState) => void; now: () => Customization; hush: (on: boolean) => void; sync: () => Promise<void>; putBack: (document: Customization) => void; askForNodes: (missing: string) => void; say: (text: string) => void;
};

const nothing = () => undefined;
const STANDARD: Customize = { document: STOCK_STATE.document, safe: false, problems: [], version: 0, editing: false, pointed: null, notes: [], panel: null, openPanel: nothing, setEditing: nothing, point: nothing, change: nothing, draft: nothing, settle: nothing,
  undo: nothing, redo: nothing, canUndo: false, canRedo: false, restore: nothing, adopt: nothing, now: () => STOCK_STATE.document, hush: nothing, sync: async () => undefined, putBack: nothing, askForNodes: nothing, say: nothing };
const Context = createContext<Customize>(STANDARD);
const engine = () => import("@/lib/customize/engine");
const Editor = dynamic(() => import("./editor").then(module => module.Editor), { ssr: false });
const keepsTheAppAsItIsUntilTheNextChange = () => undefined;
const REDRAWS = new Set<Change["op"]>(["options", "show", "place", "remove_page", "reset"]);

export const useCustomize = () => useContext(Context);

function glide(update: () => void) {
  if (!("startViewTransition" in document) || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return update();
  document.startViewTransition(() => flushSync(update));
}

export function CustomizeProvider({ initial = STOCK_STATE, children }: { initial?: CustomizeState; children: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [seen, setSeen] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [pointed, point] = useState<Pointed | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [trial, setTrial] = useState<{ document: Customization; css: string } | null>(null);
  const [steps, setSteps] = useState({ back: 0, ahead: 0 }), [origin, setOrigin] = useState(initial.version);
  const trail = useRef<{ past: Customization[]; future: Customization[] }>({ past: [], future: [] });
  const [notes, setNotes] = useState<string[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const latest = useRef(state), waiting = useRef<Change[]>([]), saving = useRef(0), queue = useRef(Promise.resolve()), drafted = useRef<Change[] | null>(null), hushed = useRef(false);
  const [later, cancelLater] = useDelay();

  if (initial !== seen) {
    setSeen(initial);
    if (initial.version > state.version || initial.safe !== state.safe) setState(initial);
    if (!steps.back && !steps.ahead) setOrigin(initial.version);
  }
  useEffect(() => { if (state.version >= latest.current.version) latest.current = state; }, [state]);
  const show = useCallback((next: CustomizeState, still?: boolean) => {
    latest.current = next;
    const update = () => { setState(next); setTrial(null); };
    if (still) update(); else glide(update);
  }, []);
  const say = useCallback((text: string, undo?: () => void, error?: boolean) => setToast({ key: Date.now(), text, undo, error }), []);

  const save = useCallback((run: () => Promise<ActionResult>) => {
    saving.current++;
    queue.current = queue.current.then(async () => {
      const result = await run().catch(() => ({ error: "The change could not be saved; try again" }));
      saving.current--;
      if ("error" in result) {
        say(result.error, undefined, true);
        const stored = await fetch("/api/customize", { cache: "no-store" }).then(response => response.ok ? response.json() as Promise<{ state: CustomizeState }> : null).catch(keepsTheAppAsItIsUntilTheNextChange);
        if (stored) show(stored.state);
        return;
      }
      if (!saving.current && !waiting.current.length) { latest.current = result.state; setState(result.state); }
    });
  }, [say, show]);
  const flush = useCallback(() => {
    cancelLater();
    const changes = waiting.current;
    if (!changes.length) return;
    waiting.current = [];
    save(() => changeApp(changes, changes.some(change => REDRAWS.has(change.op))));
  }, [cancelLater, save]);

  const remember = useCallback((past: Customization[], future: Customization[]) => {
    trail.current = { past: past.slice(-50), future };
    setSteps({ back: past.length, ahead: future.length });
  }, []);
  const step = useCallback((back: boolean) => {
    flush();
    const { past, future } = trail.current, target = (back ? past : future).at(-1);
    setToast(null);
    const now = latest.current.document;
    if (!target) {
      if (back && origin > 0) save(async () => {
        const result = await restoreApp(origin - 1);
        if (!("error" in result)) { setOrigin(origin - 1); remember([], [...future, now]); show(result.state); }
        return result;
      });
      return;
    }
    if (back) remember(past.slice(0, -1), [...future, now]); else remember([...past, now], future.slice(0, -1));
    void engine().then(({ compileLook }) => {
      show({ ...latest.current, document: target, css: compileLook(target.look).css });
      save(() => putBackApp(target, back ? "Undid the last change" : "Redid the last change"));
    });
  }, [flush, origin, remember, save, show]);
  const putBack = useCallback((target: Customization) => {
    flush();
    remember([...trail.current.past, latest.current.document], []);
    void engine().then(({ compileLook }) => {
      show({ ...latest.current, document: target, css: compileLook(target.look).css });
      save(() => putBackApp(target, "Undid the last change"));
    });
  }, [flush, remember, save, show]);
  const now = useCallback(() => latest.current.document, []);
  const hush = useCallback((on: boolean) => { hushed.current = on; }, []);
  const undo = useCallback(() => step(true), [step]);
  const redo = useCallback(() => step(false), [step]);

  const change = useCallback((changes: Change[], { still, say: text, then }: ChangeOptions = {}) => {
    drafted.current = null;
    void engine().then(({ applyChanges, compileLook }) => {
      const now = latest.current, patched = applyChanges(now.document, changes);
      if (patched.errors.length) { setTrial(null); return say(patched.errors[0]?.replace(/^Change \d+ \([a-z_]+\): /, "") ?? "That did not work", undefined, true); }
      setNotes(patched.notes);
      remember(still && waiting.current.length ? trail.current.past : [...trail.current.past, now.document], []);
      show({ ...now, document: patched.document, css: patched.document.look === now.document.look ? now.css : compileLook(patched.document.look).css }, still);
      waiting.current.push(...changes);
      if (text) say(text, undo);
      if (then) { flush(); void queue.current.then(() => then(patched.document)); } else if (waiting.current.length > 30) flush(); else later(flush, still ? 500 : 60);
    });
  }, [flush, later, remember, say, show, undo]);
  const draft = useCallback((changes: Change[] | null) => {
    drafted.current = changes;
    if (!changes) return setTrial(null);
    void engine().then(({ applyChanges, compileLook }) => {
      if (drafted.current !== changes) return;
      const patched = applyChanges(latest.current.document, changes);
      if (!patched.errors.length) setTrial({ document: patched.document, css: patched.document.look === latest.current.document.look ? latest.current.css : compileLook(patched.document.look).css });
    });
  }, []);
  const settle = useCallback(() => { const changes = drafted.current; if (changes) change(changes); }, [change]);

  const adopt = useCallback((next: CustomizeState) => {
    const now = latest.current;
    if (next.version === now.version) return;
    remember([...trail.current.past, now.document], []);
    show(next);
    router.refresh();
  }, [remember, router, show]);
  const restore = useCallback((version: number) => {
    flush();
    save(async () => { const result = await restoreApp(version); if (!("error" in result)) adopt(result.state); return result; });
  }, [adopt, flush, save]);

  const sync = useCallback(async () => {
    flush();
    await queue.current;
    const response = await fetch("/api/customize", { cache: "no-store" });
    if (!response.ok) return;
    const { state: next, summary } = await response.json() as { state: CustomizeState; summary: string };
    if (next.version === latest.current.version) return;
    const known = latest.current.document.own.map(page => page.id), made = next.document.own.find(page => !known.includes(page.id));
    adopt(next);
    if (!hushed.current) say(summary, undo);
    if (made && !window.location.pathname.startsWith("/ai")) router.push(ownPageHref(made.id));
  }, [adopt, flush, router, say, undo]);
  useAppEvent(CUSTOMIZED_EVENT, () => { void sync().catch(keepsTheAppAsItIsUntilTheNextChange); });
  useWindowEvent("visibilitychange", () => { if (document.hidden) flush(); });

  const asked = useRef("");
  const askForNodes = useCallback((missing: string) => {
    const key = `${latest.current.version}:${missing}`;
    if (asked.current === key) return;
    asked.current = key;
    void queue.current.then(() => router.refresh());
  }, [router]);
  const edit = useCallback((on: boolean) => { if (on) void engine(); point(null); setPanel(null); setTrial(null); setEditing(on); }, []);
  const openPanel = useCallback((next: Panel | null) => { if (next) { void engine(); setEditing(true); } setPanel(next); }, []);

  const shown = trial ?? state;
  useEffect(() => { document.documentElement.dataset.look = String(shown.css.length ? hash(shown.css) : ""); }, [shown.css]);
  const active = editing && !state.safe;
  useEffect(() => { document.documentElement.toggleAttribute("data-customizing", active); return () => document.documentElement.removeAttribute("data-customizing"); }, [active]);
  const { document: shownDocument } = shown, { safe, problems, version } = state;
  const value = useMemo<Customize>(() => ({ document: shownDocument, safe, problems, version, editing: active, pointed, notes, panel, openPanel, setEditing: edit, point, change, draft, settle, undo, redo, canUndo: steps.back > 0 || origin > 0, canRedo: steps.ahead > 0, restore, adopt, now, hush, sync, putBack, askForNodes, say }),
    [shownDocument, safe, problems, version, active, pointed, notes, panel, openPanel, edit, change, draft, settle, undo, redo, steps, origin, restore, adopt, now, hush, sync, putBack, askForNodes, say]);
  return <Context value={value}>
    <style id="moneo-look" dangerouslySetInnerHTML={{ __html: shown.css }} />
    {children}
    {active && <Editor />}
    <Toast message={toast} onDone={() => setToast(null)} />
  </Context>;
}

const hash = (text: string) => { let value = 0; for (let at = 0; at < text.length; at++) value = (value * 31 + text.charCodeAt(at)) | 0; return value; };
