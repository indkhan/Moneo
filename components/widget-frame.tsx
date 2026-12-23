"use client";

import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { MoreHorizontal, X } from "lucide-react";
import type { Cells } from "@/lib/home-cells";
import { cellPixels, GRID_GAP, pixelCells } from "@/lib/home-pack";
import type { WidgetCustom } from "@/lib/widget-custom";
import { widgetCard } from "./widget-style";
import { WidgetCustomize, type CustomizeOptions } from "./widget-customize";

export type WidgetFit = { smallest?: number; tallest?: number; hint?: string };
export type WidgetSlot = { label: string; cells: Cells; smallest: Cells; defaults: Cells; hide?: () => void; resetSize?: () => void; report: (fit: WidgetFit) => void;
  custom?: WidgetCustom; customize?: (next: WidgetCustom | undefined, text: string) => void; knowParts?: (ids: string[]) => void };
export const WidgetSlotContext = createContext<WidgetSlot | null>(null);
export const useWidgetSlot = () => useContext(WidgetSlotContext);

type WidgetFrameProps = {
  title: ReactNode; name?: string; label?: string; id?: string; icon?: ReactNode; meta?: ReactNode; actions?: ReactNode;
  open?: string; onOpen?: () => void; ask?: string; ai?: boolean; busy?: boolean; loading?: boolean; fitted?: boolean; customize?: CustomizeOptions; className?: string; children?: ReactNode;
};

export function WidgetFrame({ title, name, label, id, icon, meta, actions, open, onOpen, ask, ai, busy, loading, fitted, customize, className, children }: WidgetFrameProps) {
  const heading = useId();
  const slot = useWidgetSlot();
  const named = name ?? (typeof title === "string" ? title : label) ?? slot?.label ?? "Widget";
  return <section id={id} aria-label={label} aria-labelledby={label ? undefined : heading} aria-busy={busy || loading || undefined} data-part="card"
    className={`${widgetCard} ${slot ? "flex h-full flex-col overflow-hidden max-sm:p-4" : ""} ${busy ? "[&>:not(header)]:opacity-60 [&>:not(header)]:transition-opacity" : ""} ${className ?? ""}`}>
    <header className="flex min-h-7 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1">
      <h2 id={heading} className="flex min-w-0 items-center gap-2 text-sm font-medium">{icon}<span className="min-w-0 truncate">{title}</span></h2>
      {meta && <span className="min-w-0 truncate font-mono text-[11px] text-subtle max-sm:order-last max-sm:basis-full">{meta}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-2">{actions}<WidgetMenu name={named} open={open} onOpen={onOpen} ask={ask} ai={ai} customize={customize} /></span>
    </header>
    {loading && <p role="status" className="sr-only">Loading…</p>}
    {slot ? <FitBody slot={slot} fitted={fitted || loading} open={open} onOpen={onOpen} className={className}>{children}</FitBody> : children}
  </section>;
}

const FOOTER = 24;
const GROW_LEAST = 96;
const feedRows = (content: HTMLElement) => [...content.querySelectorAll<HTMLElement>("[data-feed] > li")].filter(row => row.getClientRects().length > 0);

function FitBody({ slot, fitted, open, onOpen, className, children }: { slot: WidgetSlot; fitted?: boolean; open?: string; onOpen?: () => void; className?: string; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState<{ shown: number; total: number } | null>(null);
  const report = useRef(slot.report);
  useLayoutEffect(() => { report.current = slot.report; });
  useLayoutEffect(() => {
    const box = body.current, content = inner.current, frame = box?.parentElement;
    if (fitted || !box || !content || !frame) return;
    const fitRows = () => {
      for (const row of content.querySelectorAll("[data-fit-cut]")) row.removeAttribute("data-fit-cut");
      const grow = content.querySelector<HTMLElement>("[data-fit-grow]");
      grow?.style.removeProperty("height");
      const drops = [...content.querySelectorAll<HTMLElement>("[data-fit-drop]")];
      const rows = feedRows(content), room = box.clientHeight, whole = content.offsetHeight, chrome = frame.offsetHeight - room;
      const heights = rows.map(row => row.offsetHeight);
      const first = rows.map(row => !row.previousElementSibling);
      const cuttable = heights.reduce((sum, height, index) => first[index] ? sum : sum + height, 0);
      for (const drop of drops) drop.setAttribute("data-fit-cut", "");
      const bare = content.offsetHeight;
      for (const drop of drops) drop.removeAttribute("data-fit-cut");
      const squeeze = grow && !drops.includes(grow) ? Math.max(0, grow.offsetHeight - GROW_LEAST) : 0;
      const needed = bare - squeeze - cuttable + (cuttable ? FOOTER : 0);
      const stretched = grow ? grow.offsetHeight + room - whole : 0;
      if (grow && (stretched >= GROW_LEAST || squeeze)) grow.style.height = `${Math.max(stretched, GROW_LEAST)}px`;
      const dropped: HTMLElement[] = [];
      for (const drop of drops.reverse()) {
        if (content.offsetHeight <= room) break;
        drop.setAttribute("data-fit-cut", "");
        dropped.push(drop);
      }
      const hidden: number[] = [];
      if (content.offsetHeight > room) for (let index = rows.length - 1; index >= 0 && content.offsetHeight > room - FOOTER; index--) {
        if (first[index]) continue;
        rows[index]?.setAttribute("data-fit-cut", "");
        hidden.unshift(index);
      }
      setCut(current => {
        const next = hidden.length ? { shown: rows.length - hidden.length, total: rows.length } : null;
        return current?.shown === next?.shown && current?.total === next?.total ? current : next;
      });
      let gained = 0, more = 0;
      for (const index of hidden) { gained += heights[index] ?? 0; if (gained > cellPixels(1) + GRID_GAP) break; more++; }
      report.current({ smallest: pixelCells(needed + chrome), tallest: grow ? undefined : pixelCells(whole + chrome),
        hint: dropped.length ? "Taller shows more" : hidden.length ? more ? `One row taller shows ${more} more` : "Taller shows more rows" : undefined });
    };
    fitRows();
    const observer = new ResizeObserver(fitRows);
    observer.observe(box);
    observer.observe(content);
    return () => observer.disconnect();
  }, [fitted]);
  if (fitted) return <div className="relative flex min-h-0 flex-1 flex-col">{children}</div>;
  const more = cut && `${cut.shown} of ${cut.total} →`;
  return <div ref={body} className="relative min-h-0 flex-1 overflow-hidden [&_[data-fit-cut]]:hidden">
    <div ref={inner} className={`flow-root ${className ?? ""}`}>{children}</div>
    {more && (onOpen ? <button type="button" onClick={onOpen} className="h-6 text-left text-xs font-medium text-brand hover:underline">{more}</button>
      : open ? <Link href={open} className="block h-6 w-fit pt-1 text-xs font-medium text-brand hover:underline">{more}</Link>
      : <p className="h-6 pt-1 text-xs text-muted-foreground">{cut.shown} of {cut.total} · taller shows all</p>)}
  </div>;
}

const item = "flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-40 disabled:hover:bg-transparent";
const sized = ({ w, h }: Cells) => `${w}×${h}`;

function WidgetMenu({ name, open, onOpen, ask, ai, customize }: { name: string; open?: string; onOpen?: () => void; ask?: string; ai?: boolean; customize?: CustomizeOptions }) {
  const slot = useWidgetSlot();
  const [shown, setShown] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const canCustomize = slot?.customize && customize && (customize.parts.length > 1 || customize.charts) ? slot.customize : null;
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!shown) return;
    root.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setShown(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [shown]);
  if (!open && !onOpen && !ask && !slot) return null;
  const close = () => { setShown(false); button.current?.focus(); };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); return close(); }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)")];
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
  };
  const about = [ai ? "Made by AI" : null, slot ? `now ${sized(slot.cells)} · smallest ${sized(slot.smallest)}` : null].filter(Boolean).join(" · ");
  const atDefault = slot && slot.cells.w === slot.defaults.w && slot.cells.h === slot.defaults.h;
  return <span ref={root} className="relative">
    <button ref={button} type="button" aria-label={`Options for ${name}`} aria-haspopup="menu" aria-expanded={shown} onClick={() => setShown(value => !value)}
      className="-my-1 -mr-1.5 flex size-7 items-center justify-center rounded-md text-subtle hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground pointer-coarse:size-11">
      <MoreHorizontal className="size-4" aria-hidden="true" /></button>
    {shown && <div role="menu" aria-label={`Options for ${name}`} onKeyDown={keys} onClick={event => { if ((event.target as HTMLElement).closest("[role=menuitem]")) setShown(false); }}
      className="absolute top-full right-0 z-30 mt-1 grid w-max min-w-48 gap-0.5 rounded-lg border border-border bg-card p-1 font-normal shadow-lg">
      {onOpen ? <button role="menuitem" type="button" onClick={onOpen} className={item}>Open full view</button>
        : open && <Link role="menuitem" href={open} className={item}>Open full view</Link>}
      {ask && <Link role="menuitem" href={ask} className={item}>Ask AI</Link>}
      {canCustomize && <button role="menuitem" type="button" aria-haspopup="dialog" onClick={() => setCustomizing(true)} className={item}>Customize…</button>}
      {slot?.resetSize && <button role="menuitem" type="button" disabled={atDefault ?? false} onClick={slot.resetSize} className={item}>Reset to {ai ? "suggested" : "default"} size ({sized(slot.defaults)})</button>}
      {slot?.hide && <button role="menuitem" type="button" onClick={slot.hide} className={item}>Hide</button>}
      {about && <p className="border-t border-border px-2.5 pt-1.5 pb-1 text-xs text-muted-foreground">{about}</p>}
    </div>}
    {customizing && canCustomize && customize && <WidgetCustomize name={name} options={customize} customize={canCustomize} anchor={button} onClose={() => setCustomizing(false)} />}
  </span>;
}

export function WidgetFullView({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} aria-label={title} onClose={onClose} onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}
    className="m-auto mb-0 max-h-[85dvh] w-full max-w-3xl overflow-y-auto rounded-t-2xl border border-border bg-card p-6 text-foreground backdrop:bg-black/40 sm:mb-auto sm:rounded-2xl sm:p-7">
    <div className="mb-3 flex items-center gap-2"><h2 className="mr-auto min-w-0 truncate text-base font-medium">{title}</h2>
      <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="-mr-2 rounded-lg p-2 hover:bg-muted"><X className="size-4" aria-hidden="true" /></button></div>
    {children}
  </dialog>;
}

export function WidgetNote({ kind, className, children }: { kind: "empty" | "error"; className?: string; children: ReactNode }) {
  return <p role={kind === "error" ? "alert" : undefined} className={`text-sm ${kind === "error" ? "text-foreground" : "text-muted-foreground"} ${className ?? ""}`}>{children}</p>;
}
