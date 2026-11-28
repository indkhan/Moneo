"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { MoreHorizontal, X } from "lucide-react";
import type { CardSize } from "@/lib/cards/sizes";
import { widgetCard } from "./widget-style";

export type WidgetSlot = { label: string; size: CardSize; hide: () => void };
export const WidgetSlotContext = createContext<WidgetSlot | null>(null);
export const useWidgetSlot = () => useContext(WidgetSlotContext);

type WidgetFrameProps = {
  title: ReactNode; name?: string; label?: string; id?: string; icon?: ReactNode; meta?: ReactNode; actions?: ReactNode;
  open?: string; onOpen?: () => void; ask?: string; ai?: boolean; busy?: boolean; loading?: boolean; className?: string; children?: ReactNode;
};

export function WidgetFrame({ title, name, label, id, icon, meta, actions, open, onOpen, ask, ai, busy, loading, className, children }: WidgetFrameProps) {
  const heading = useId();
  const slot = useWidgetSlot();
  const named = name ?? (typeof title === "string" ? title : label) ?? slot?.label ?? "Widget";
  return <section id={id} aria-label={label} aria-labelledby={label ? undefined : heading} aria-busy={busy || loading || undefined}
    className={`${widgetCard} ${busy ? "[&>:not(header)]:opacity-60 [&>:not(header)]:transition-opacity" : ""} ${className ?? ""}`}>
    <header className="flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1">
      <h2 id={heading} className="flex min-w-0 items-center gap-2 text-sm font-medium">{icon}<span className="min-w-0 truncate">{title}</span></h2>
      {meta && <span className="min-w-0 truncate font-mono text-[11px] text-subtle max-sm:order-last max-sm:basis-full">{meta}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-2">{actions}<WidgetMenu name={named} open={open} onOpen={onOpen} ask={ask} ai={ai} /></span>
    </header>
    {loading && <p role="status" className="sr-only">Loading…</p>}
    {children}
  </section>;
}

const item = "flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none";

function WidgetMenu({ name, open, onOpen, ask, ai }: { name: string; open?: string; onOpen?: () => void; ask?: string; ai?: boolean }) {
  const slot = useWidgetSlot();
  const [shown, setShown] = useState(false);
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
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]")];
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
  };
  const about = [ai ? "Made by AI" : null, slot ? `now ${slot.size}` : null].filter(Boolean).join(" · ");
  return <span ref={root} className="relative">
    <button ref={button} type="button" aria-label={`Options for ${name}`} aria-haspopup="menu" aria-expanded={shown} onClick={() => setShown(value => !value)}
      className="-my-1 -mr-1.5 flex size-7 items-center justify-center rounded-md text-subtle hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground pointer-coarse:size-11">
      <MoreHorizontal className="size-4" aria-hidden="true" /></button>
    {shown && <div role="menu" aria-label={`Options for ${name}`} onKeyDown={keys} onClick={event => { if ((event.target as HTMLElement).closest("[role=menuitem]")) setShown(false); }}
      className="absolute top-full right-0 z-30 mt-1 grid w-max min-w-48 gap-0.5 rounded-lg border border-border bg-card p-1 font-normal shadow-lg">
      {onOpen ? <button role="menuitem" type="button" onClick={onOpen} className={item}>Open full view</button>
        : open && <Link role="menuitem" href={open} className={item}>Open full view</Link>}
      {ask && <Link role="menuitem" href={ask} className={item}>Ask AI</Link>}
      {slot && <button role="menuitem" type="button" onClick={slot.hide} className={item}>Hide</button>}
      {about && <p className="border-t border-border px-2.5 pt-1.5 pb-1 text-xs text-muted-foreground">{about.charAt(0).toUpperCase() + about.slice(1)}</p>}
    </div>}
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
