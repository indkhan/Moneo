"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { Toast, type ToastMessage } from "@/components/app-shell";
import { changeApp, putBackApp, restoreApp, type ActionResult } from "@/lib/customize/actions";
import { ownPageHref, STOCK_STATE, type Customization, type CustomizeState, CUSTOMIZED_EVENT, cardOfSection, bandsOf, resolvePage, type Placed, sectionInfo } from "@/lib/customize/layout";
import type { Change } from "@/lib/customize/apply";
import { useDelay, useAppEvent, useWindowEvent } from "@/lib/use-polling";
import type { Version } from "@/lib/customize/store";
import { outlineButton } from "@/components/form-styles";
import { Skeleton, Empty } from "@/components/ui/page";
import { cellPixels, type Cells, type WidgetCustom } from "@/lib/home-pack";
import { cn } from "@/lib/utils";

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
const engine = () => import("@/lib/customize/apply");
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

type EditData = { versions: Version[]; cards: { section: string; title: string }[]; categories: string[] };
let known: EditData | null = null;
const showsWhatItKnew = () => undefined;
export function useEditData(refreshOn?: number) {
  const [data, setData] = useState(known);
  const reload = useCallback(() => {
    void fetch("/api/customize?edit", { cache: "no-store" }).then(async response => { if (response.ok) { known = await response.json() as EditData; setData(known); } }).catch(showsWhatItKnew);
  }, []);
  useEffect(reload, [reload, refreshOn]);
  return { data, reload };
}

const button = "h-8 rounded-md px-2.5 text-[13px] font-medium hover:bg-foreground/10 max-lg:h-10";
export function CustomizeNotice() {
  const { safe, problems, document: customization, adopt, say } = useCustomize(), [busy, setBusy] = useState(false);
  if (!safe && !problems.length) return null;
  const reset = async () => {
    setBusy(true);
    const result = await restoreApp(0).catch(() => ({ error: "That did not work; try again" }));
    if ("error" in result) { setBusy(false); say(result.error); } else if (safe) window.open("/safe?off", "_self"); else { setBusy(false); adopt(result.state); }
  };
  const keep = async () => {
    setBusy(true);
    const result = await putBackApp(customization, "Dropped what could not be read").catch(() => ({ error: "That did not work; try again" }));
    setBusy(false);
    if ("error" in result) say(result.error); else adopt(result.state);
  };
  return <aside role="status" data-part="notice" className="flex flex-wrap items-center gap-x-1 gap-y-1 border-b border-border bg-muted py-1.5 pl-5 pr-3 text-[13px] sm:pl-8 lg:rounded-t-2xl lg:pl-10">
    <p className="mr-auto min-w-0">{safe ? "Safe view: the standard app" : problems[0]}</p>
    <button type="button" disabled={busy} onClick={() => void reset()} className={button}>Reset everything</button>
    {safe ? <a href="/safe?off" className={`${button} inline-flex items-center`}>Back to mine</a> : <button type="button" disabled={busy} onClick={() => void keep()} className={button}>Keep the rest</button>}
  </aside>;
}

const Tools = dynamic(() => import("./section-tools").then(module => module.SectionTools), { ssr: false });
const CanvasEmpty = dynamic(() => import("./section-tools").then(module => module.CanvasEmpty), { ssr: false });
const COLUMNS = { wide: 12, left: 6, right: 6 } as const;
const nothingToReport = () => undefined;
function CardSlot({ section, title, children }: { section: Placed; title: string; children: ReactNode }) {
  const h = section.rows ?? 4, w = COLUMNS[section.place];
  const slot = useMemo<WidgetSlot>(() => ({ label: title, cells: { w, h }, smallest: { w: 3, h: 3 }, defaults: { w, h }, report: nothingToReport }), [title, w, h]);
  return <div style={{ height: cellPixels(h) }} className="[&>*]:h-full"><WidgetSlotContext value={slot}>{children}</WidgetSlotContext></div>;
}
export function PageCanvas({ page, nodes, left, titles }: { page: string; nodes: Record<string, ReactNode>; left: string[]; titles: Record<string, string> }) {
  const { document, editing, pointed, askForNodes, openPanel } = useCustomize();
  const sections = resolvePage(page, document).filter(section => !section.hidden && (!cardOfSection(section.id) || Object.hasOwn(titles, section.id) || !Object.hasOwn(nodes, section.id)));
  const missing = sections.filter(section => !Object.hasOwn(nodes, section.id) && !left.includes(section.id)).map(section => section.id).join(" ");
  useEffect(() => { if (missing) askForNodes(missing); }, [missing, askForNodes]);
  const order = sections.map(section => section.id).join(" "), known = useRef<string[]>([]);
  useEffect(() => {
    const ids = order.split(" "), fresh = ids.filter(id => !known.current.includes(id)), arrived = known.current.length > 0 && fresh.length === 1 ? fresh[0] : undefined;
    known.current = ids;
    if (editing && arrived) window.document.querySelector(`[data-canvas] [data-section="${arrived}"]`)?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [order, editing]);
  const label = (id: string) => sectionInfo(page, id)?.label ?? titles[id] ?? "Card";
  const slot = (section: Placed) => {
    const { id } = section, node = nodes[id], waiting = !Object.hasOwn(nodes, id);
    if (!editing && !waiting && (node === null || node === undefined || node === false)) return null;
    const chosen = pointed?.page === page && pointed.section === id;
    return <div key={id} data-slot data-part="section" data-section={id} data-place={section.place} data-close={sectionInfo(page, id)?.close} style={editing ? { viewTransitionName: `slot-${id.replace(/[^a-z0-9]/gi, "-")}` } as CSSProperties : undefined}
      className={cn("min-w-0", editing && "group/slot relative scroll-mb-32 scroll-mt-8 cursor-grab rounded-sm outline-1 outline-offset-[11px] transition-[outline-color] outline-dashed", editing && (chosen ? "outline-2 outline-solid outline-brand" : "outline-input hover:outline-muted-foreground"))}>
      <div data-slot-body data-label={label(id)} inert={editing} className={editing ? "pointer-events-none select-none" : undefined}>
        {waiting ? <div style={{ height: cardOfSection(id) ? cellPixels(section.rows ?? 4) : 160 }}><Skeleton className="h-full" /></div> : cardOfSection(id) ? <CardSlot section={section} title={label(id)}>{node}</CardSlot> : node}
      </div>
      {editing && <Tools page={page} section={section} label={label(id)} />}
    </div>;
  };
  return <div data-canvas data-page={page} data-editing={editing || undefined} className={editing ? "pb-40 pt-9" : undefined}>
    {bandsOf(sections).map(band => {
      if (band.kind === "wide") return slot(band.section);
      const first = [...band.left, ...band.right][0];
      return <div key={`columns:${first?.id}`} data-columns={document.pages[page]?.split ?? "even"}>
        <div data-column="left">{band.left.map(slot)}</div><div data-column="right">{band.right.map(slot)}</div></div>;
    })}
    {!editing && !sections.length && <Empty action={<button type="button" onClick={() => openPanel("add")} className={outlineButton}>Add a card</button>}>Nothing here yet.</Empty>}
    {editing && <CanvasEmpty empty={!sections.length} />}
  </div>;
}

export type WidgetFit = { smallest?: number; tallest?: number; hint?: string };
export type WidgetSlot = { label: string; cells: Cells; smallest: Cells; defaults: Cells; hide?: () => void; resetSize?: () => void; report: (fit: WidgetFit) => void;
  custom?: WidgetCustom; customize?: (next: WidgetCustom | undefined, text: string) => void; knowParts?: (ids: string[]) => void };
export const WidgetSlotContext = createContext<WidgetSlot | null>(null);
export const useWidgetSlot = () => useContext(WidgetSlotContext);
