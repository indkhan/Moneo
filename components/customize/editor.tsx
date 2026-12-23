"use client";

import { ArrowUp, Check, History, Menu, Palette, Plus, Redo2, Undo2, X, type LucideIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { ASK_EVENT, type AskSeed } from "@/components/ask-about";
import { cn } from "@/lib/utils";
import { NavEditor } from "./nav-editor";
import { AddPanel, HistoryPanel, LookPanel, PanelFrame } from "./panels";
import { useCustomize, type Panel } from "./provider";

const PANELS: [Panel, string, LucideIcon][] = [["look", "Look", Palette], ["add", "Add", Plus], ["menu", "Menu", Menu], ["history", "History", History]];
const icon = "grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30 max-lg:size-10";
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) && (target as HTMLInputElement).type !== "color"));

export function askToChange(question: string, about?: AskSeed["about"]) {
  window.dispatchEvent(new CustomEvent<AskSeed>(ASK_EVENT, { detail: { question, about, send: true } }));
}

export function Editor() {
  const { panel, openPanel, pointed, point, undo, redo, canUndo, canRedo, setEditing } = useCustomize();
  const [text, setText] = useState("");
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape") {
      if (document.querySelector("dialog:modal")) return;
      event.preventDefault();
      if (pointed) point(null); else if (panel) openPanel(null); else setEditing(false);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !typing(event.target)) { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  const ask = () => {
    const question = text.trim();
    if (!question) return;
    askToChange(question, pointed ? { kind: "section", id: `${pointed.page}/${pointed.section}`, label: pointed.label } : undefined);
    setText("");
    openPanel(null);
  };
  return <div style={{ viewTransitionName: "customize-dock" }} className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 lg:bottom-6 lg:left-59 lg:right-2 lg:[html[data-ai-panel]_&]:right-114">
    {panel === "look" && <PanelFrame title="Look"><LookPanel /></PanelFrame>}
    {panel === "add" && <PanelFrame title="Add"><AddPanel /></PanelFrame>}
    {panel === "menu" && <PanelFrame title="Menu"><NavEditor /></PanelFrame>}
    {panel === "history" && <PanelFrame title="History"><HistoryPanel /></PanelFrame>}
    <div role="toolbar" aria-label="Customize" className="pointer-events-auto flex w-full items-center gap-1 border border-border bg-card p-1.5 shadow-[0_16px_48px_-12px_rgb(0_0_0/0.35)] max-lg:flex-wrap max-lg:rounded-t-2xl max-lg:border-x-0 max-lg:border-b-0 max-lg:px-3 max-lg:pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:w-[min(760px,calc(100%-3rem))] lg:rounded-2xl">
      {PANELS.map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={panel === id} onClick={() => openPanel(panel === id ? null : id)}
        className={cn("flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors max-lg:order-2 max-lg:h-10", id === "menu" && "lg:hidden", panel === id ? "bg-foreground text-background" : "hover:bg-muted")}><Icon className="size-4" aria-hidden="true" /><span className="max-sm:sr-only">{label}</span></button>)}
      <form onSubmit={event => { event.preventDefault(); ask(); }} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-muted pl-2 pr-1 focus-within:ring-1 focus-within:ring-input max-lg:order-1 max-lg:mb-1 max-lg:basis-full lg:mx-1">
        {pointed && <span className="flex h-6 max-w-36 shrink-0 items-center gap-1 rounded-md bg-background pl-2 pr-1 text-xs font-medium"><span className="truncate">{pointed.label}</span><button type="button" aria-label="Clear selection" onClick={() => point(null)} className="grid size-4 place-items-center rounded text-muted-foreground hover:text-foreground"><X className="size-3" aria-hidden="true" /></button></span>}
        <input value={text} onChange={event => setText(event.target.value)} aria-label="Ask for a change" placeholder={pointed ? "Change this…" : "Ask for any change…"} maxLength={1000} className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground max-lg:h-10 max-lg:text-base" />
        <button aria-label="Ask" disabled={!text.trim()} className="grid size-7 shrink-0 place-items-center rounded-md bg-foreground text-background disabled:opacity-25"><ArrowUp className="size-4" aria-hidden="true" /></button>
      </form>
      <button type="button" aria-label="Undo" title="Undo" disabled={!canUndo} onClick={undo} className={cn(icon, "max-lg:order-2 max-lg:ml-auto")}><Undo2 className="size-4" aria-hidden="true" /></button>
      <button type="button" aria-label="Redo" title="Redo" disabled={!canRedo} onClick={redo} className={cn(icon, "max-lg:order-2")}><Redo2 className="size-4" aria-hidden="true" /></button>
      <button type="button" onClick={() => setEditing(false)} className="flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[13px] font-medium text-primary-foreground hover:opacity-90 max-lg:order-2 max-lg:h-10"><Check className="size-4" aria-hidden="true" />Done</button>
    </div>
  </div>;
}
