"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { MoreHorizontal, X, Check } from "lucide-react";
import { type Cells, cellPixels, GRID_GAP, pixelCells, ACCENT_NAMES, ACCENTS, CHART_TYPES, chooseLook, choosePart, type PartChoice, type WidgetCustom } from "@/lib/home-pack";
import { widgetCard, segment, segmentedGroup } from "./form-styles";
import { useWidgetSlot, type WidgetSlot } from "@/components/customize/provider";
import { Skeleton } from "@/components/ui/page";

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

export type CustomizeOptions = { parts: { id: string; label: string }[]; charts: boolean; custom?: WidgetCustom };
const CHOICES: { choice: PartChoice | null; label: string; title: string }[] = [
  { choice: null, label: "Show", title: "Show when it fits" },
  { choice: "pin", label: "Pin", title: "Always show" },
  { choice: "hide", label: "Hide", title: "Never show" },
];
const SAID = { pin: "pinned", hide: "hidden" } as const;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const PHONE = "(max-width: 639px)";
const NOTICE_ROOM = 88;
function WidgetCustomize({ name, options, customize, anchor, onClose }: {
  name: string; options: CustomizeOptions; customize: (next: WidgetCustom | undefined, text: string) => void; anchor: RefObject<HTMLElement | null>; onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closed = useRef(onClose);
  useLayoutEffect(() => { closed.current = onClose; });
  useLayoutEffect(() => {
    const element = panel.current, opener = anchor.current;
    if (!element) return;
    const place = () => {
      const rect = opener?.getBoundingClientRect();
      if (!rect || matchMedia(PHONE).matches) { element.style.top = element.style.left = ""; return; }
      element.style.top = `${Math.max(8, Math.min(rect.bottom + 4, innerHeight - element.offsetHeight - NOTICE_ROOM))}px`;
      element.style.left = `${Math.max(8, Math.min(rect.right - element.offsetWidth, innerWidth - element.offsetWidth - 8))}px`;
    };
    const toggled = (event: Event) => { if ((event as ToggleEvent).newState === "closed") closed.current(); };
    element.addEventListener("toggle", toggled);
    element.showPopover();
    place();
    element.querySelector<HTMLElement>("button[aria-pressed=true], button")?.focus();
    addEventListener("resize", place);
    addEventListener("scroll", place, true);
    return () => {
      element.removeEventListener("toggle", toggled);
      removeEventListener("resize", place);
      removeEventListener("scroll", place, true);
      const inside = element.contains(document.activeElement) || document.activeElement === document.body;
      if (element.matches(":popover-open")) element.hidePopover();
      if (inside) opener?.focus();
    };
  }, [anchor]);
  const { custom } = options, parts = custom?.parts ?? {};
  const shown = options.parts.filter(part => parts[part.id] !== "hide").length;
  const pick = (id: string, label: string, choice: PartChoice | null) => customize(choosePart(custom, id, choice), `${name}: ${label} ${choice ? SAID[choice] : "shown when it fits"}`);
  const heading = "eyebrow mb-1.5 text-muted-foreground";
  return <div ref={panel} popover="auto" role="dialog" aria-label={`Customize ${name}`}
    className="fixed inset-auto m-0 max-h-[calc(100dvh-96px)] w-80 overflow-y-auto rounded-xl border border-border bg-card p-4 text-foreground shadow-lg max-sm:inset-x-2 max-sm:bottom-[calc(9rem+env(safe-area-inset-bottom))] max-sm:max-h-[calc(100dvh-10rem)] max-sm:w-auto">
    <div className="mb-3 flex items-center gap-2">
      <p className="mr-auto min-w-0 truncate text-sm font-medium">Customize {name}</p>
      <button type="button" aria-label="Close" onClick={() => panel.current?.hidePopover()} className="-my-1 -mr-1.5 flex size-7 items-center justify-center rounded-md text-subtle hover:bg-muted hover:text-foreground pointer-coarse:size-11">
        <X className="size-4" aria-hidden="true" /></button>
    </div>
    {options.parts.length > 1 && <section aria-label="Parts" className="mb-4">
      <p className={heading}>Parts</p>
      <ul className="grid gap-1.5">{options.parts.map(part => {
        const chosen = parts[part.id] ?? null;
        return <li key={part.id} className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm">{part.label}</span>
          <div role="group" aria-label={part.label} className={`shrink-0 ${segmentedGroup}`}>{CHOICES.map(({ choice, label, title }) =>
            <button key={label} type="button" title={title} aria-pressed={chosen === choice} disabled={choice === "hide" && chosen !== "hide" && shown <= 1}
              onClick={() => { if (chosen !== choice) pick(part.id, part.label, choice); }} className={segment(chosen === choice)}>{label}</button>)}</div>
        </li>;
      })}</ul>
    </section>}
    {options.charts && <>
      <section aria-label="Chart type" className="mb-4">
        <p className={heading}>Chart</p>
        <div role="group" aria-label="Chart type" className={segmentedGroup}>{[undefined, ...CHART_TYPES].map(type =>
          <button key={type ?? "built"} type="button" aria-pressed={custom?.chart === type} onClick={() => { if (custom?.chart !== type) customize(chooseLook(custom, { chart: type }), `${name}: chart ${type ? `shown as ${type}` : "back to how it was built"}`); }}
            className={segment(custom?.chart === type)}>{type ? capital(type) : "As built"}</button>)}</div>
      </section>
      <section aria-label="Colour">
        <p className={heading}>Colour</p>
        <div role="group" aria-label="Colour" className="flex flex-wrap items-center gap-1.5">
          <button type="button" aria-pressed={!custom?.accent} onClick={() => { if (custom?.accent) customize(chooseLook(custom, { accent: undefined }), `${name}: colour back to how it was built`); }}
            className={segment(!custom?.accent)}>As built</button>
          {ACCENT_NAMES.map(accent => <button key={accent} type="button" aria-label={capital(accent)} title={capital(accent)} aria-pressed={custom?.accent === accent}
            onClick={() => { if (custom?.accent !== accent) customize(chooseLook(custom, { accent }), `${name}: colour set to ${accent}`); }}
            className="flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-card hover:ring-2 hover:ring-border aria-pressed:ring-2 aria-pressed:ring-foreground pointer-coarse:size-9" style={{ background: ACCENTS[accent] }}>
            {custom?.accent === accent && <Check className="size-3.5 text-card" aria-hidden="true" />}</button>)}
        </div>
      </section>
    </>}
    {custom && <button type="button" onClick={() => customize(undefined, `${name}: back to how it was built`)} className="mt-4 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline">Reset all</button>}
  </div>;
}

export function SectionFallback({ title, chart }: { title: string; chart?: number }) {
  return <WidgetFrame title={title} loading>
    {chart ? <Skeleton className="mt-4 rounded-lg" style={{ height: chart }} /> : <div className="mt-4 space-y-2.5"><Skeleton className="h-3.5 w-3/4" /><Skeleton className="h-3.5 w-1/2" /></div>}
  </WidgetFrame>;
}
