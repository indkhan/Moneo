"use client";

import { ArrowUp, Square, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useChatRequest } from "@/lib/ai/use-chat-request";
import type { Customization } from "@/lib/customize/document";
import { CUSTOMIZE_TOOL } from "@/lib/customize/event";
import { cn } from "@/lib/utils";
import { useCustomize } from "./provider";

const MAKE_EVENT = "moneo-make-it";
const IDEAS = ["Darker and warmer", "Bigger numbers", "Square corners, tighter spacing", "A page for my next trip"];
const IDEAS_HERE = ["Put this at the top", "Make this half width", "Hide this"];
type Outcome = { text: string; before?: Customization; failed?: string; conversation?: string };

export const makeIt = (wish: string) => { window.dispatchEvent(new CustomEvent(MAKE_EVENT, { detail: wish })); };
const showsItOnTheNextVisit = () => undefined;
const plain = (answer: string) => answer.replace(/[*_`#>]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();

export function MakeIt() {
  const { pointed, point, openPanel, now, hush, sync, putBack, document: customization } = useCustomize();
  const { send, cancel, busy } = useChatRequest();
  const [text, setText] = useState(""), [doing, setDoing] = useState(""), [outcome, setOutcome] = useState<Outcome | null>(null), [settled, setSettled] = useState(customization);
  const conversation = useRef<string | null>(null);
  const run = async (wish: string) => {
    const message = wish.trim();
    if (!message || busy) return;
    const before = now(), id = conversation.current ??= crypto.randomUUID();
    setText(""); setOutcome(null); openPanel(null); setDoing(message);
    hush(true);
    let failed = "";
    const answer = await send({ conversationId: id, message, context: { path: window.location.pathname + window.location.search, customizing: true, ...pointed && { about: { kind: "section", id: `${pointed.page}/${pointed.section}`, label: pointed.label } } } },
      event => { if (event.type === "tool" && event.name === CUSTOMIZE_TOOL && event.state === "running" && event.input && typeof event.input === "object" && "build_cards" in event.input) setDoing("Building the card"); },
      problem => { failed = problem; });
    await sync().catch(showsItOnTheNextVisit);
    hush(false);
    const after = now(), changed = JSON.stringify(after) !== JSON.stringify(before);
    setSettled(after);
    if (failed) setText(message);
    if (answer || failed || changed) setOutcome({ text: failed || plain(answer?.answer ?? "") || "Done", ...changed && { before }, ...failed && { failed: message }, ...answer && { conversation: id } });
  };
  const asked = useEffectEvent((wish: string) => { void run(wish); });
  useEffect(() => {
    const listen = (event: Event) => asked((event as CustomEvent<string>).detail);
    window.addEventListener(MAKE_EVENT, listen);
    return () => window.removeEventListener(MAKE_EVENT, listen);
  }, []);
  const shown = outcome && (outcome.failed || !outcome.before || settled === customization) ? outcome : null;
  const ideas = pointed ? IDEAS_HERE : IDEAS;
  return <form onSubmit={event => { event.preventDefault(); void run(text); }} className="group/make relative flex min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-muted pl-2 pr-1 focus-within:ring-2 focus-within:ring-brand max-lg:order-1 max-lg:mb-1 max-lg:basis-full lg:mx-1">
    {shown && <div role={shown.failed ? "alert" : "status"} className="absolute inset-x-0 bottom-[calc(100%+0.875rem)] flex items-center gap-2 rounded-xl border border-border bg-card py-2 pl-3.5 pr-2 text-[13.5px] shadow-[0_16px_48px_-12px_rgb(0_0_0/0.35)] motion-safe:animate-[toast-in_0.2s_ease-out] lg:-inset-x-10">
      <p className={cn("max-h-24 min-w-0 flex-1 overflow-y-auto", shown.failed && "text-danger")}>{shown.text}</p>
      {shown.before ? <><button type="button" onClick={() => { if (shown.before) putBack(shown.before); setOutcome(null); }} className="h-8 shrink-0 rounded-lg px-3 text-[13px] font-medium hover:bg-muted max-lg:h-10">Undo</button>
        <button type="button" onClick={() => setOutcome(null)} className="h-8 shrink-0 rounded-lg bg-foreground px-3 text-[13px] font-medium text-background max-lg:h-10">Keep</button></>
        : <>{shown.conversation && <Link href={`/ai?conversation=${shown.conversation}`} className="grid h-8 shrink-0 place-items-center rounded-lg px-3 text-[13px] font-medium hover:bg-muted max-lg:h-10">Open chat</Link>}
          <button type="button" aria-label="Dismiss" onClick={() => setOutcome(null)} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted max-lg:size-10"><X className="size-4" aria-hidden="true" /></button></>}
    </div>}
    {!busy && !shown && !text && <ul aria-label="Ideas" className="absolute bottom-[calc(100%+0.875rem)] -inset-x-3 hidden gap-1.5 max-lg:overflow-x-auto max-lg:px-3 max-lg:pb-1 lg:-inset-x-40 lg:justify-center group-focus-within/make:flex">
      {ideas.map(idea => <li key={idea}><button type="button" onClick={() => void run(idea)} className="h-8 whitespace-nowrap rounded-full border border-border bg-card px-3 text-[13px] shadow-md hover:bg-muted max-lg:h-10">{idea}</button></li>)}</ul>}
    {pointed && <span className="flex h-6 max-w-36 shrink-0 items-center gap-1 rounded-md bg-background pl-2 pr-1 text-xs font-medium"><span className="truncate">{pointed.label}</span><button type="button" aria-label="Clear selection" onClick={() => point(null)} className="grid size-4 place-items-center rounded text-muted-foreground hover:text-foreground"><X className="size-3" aria-hidden="true" /></button></span>}
    {busy ? <p role="status" className="flex h-9 min-w-0 flex-1 items-center text-sm text-muted-foreground max-lg:h-10"><span className="truncate motion-safe:animate-pulse">{doing}…</span></p>
      : <input value={text} onChange={event => setText(event.target.value)} aria-label="Ask for a change" placeholder={pointed ? "Make this…" : "Make it…"} maxLength={1000} className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none! placeholder:text-muted-foreground max-lg:h-10 max-lg:text-base" />}
    {busy ? <button type="button" aria-label="Stop" title="Stop" onClick={() => void cancel()} className="grid size-7 shrink-0 place-items-center rounded-md bg-foreground text-background"><Square className="size-3 fill-current" aria-hidden="true" /></button>
      : <button aria-label="Ask" disabled={!text.trim()} className="grid size-7 shrink-0 place-items-center rounded-md bg-foreground text-background disabled:opacity-25"><ArrowUp className="size-4" aria-hidden="true" /></button>}
  </form>;
}
