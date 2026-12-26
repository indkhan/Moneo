"use client";

import { useEffect, useRef, useState, type ComponentProps, useCallback, useLayoutEffect, useTransition, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { ChatForm, ChatMessages, RESUMED_RUN, applyChatEvent, localExchange, RegenerateButtons, type ChatItem, type PendingExchange, type Resend, type ToolStep } from "@/components/chat-workspace";
import { claimFirstPrompt, renameArtifactSafely, resizeCardVersion } from "@/app/ai/library/actions";
import { useChatPath, type ChatAnswer, type ChatStreamEvent } from "@/lib/ai/use-chat-request";
import { useAiAccess } from "@/lib/ai/use-ai-access";
import type { ChatNode, ChatAttachment } from "@/lib/ai/chat-tree";
import { usePolling, useAppEvent, useWindowEvent } from "@/lib/use-polling";
import Link from "next/link";
import { useFormStatus } from "react-dom";
import { Minimize2, Pencil, RotateCcw, Check, HousePlus, LayoutDashboard, RefreshCw } from "lucide-react";
import { SafeForm } from "@/components/app-shell";
import type { WidgetFit } from "@/components/customize/provider";
import { CardCells } from "@/components/cards/lazy-card";
import { CARD_SMALLEST, cellsLabel, HOME_COLUMNS, HOME_ROWS, phoneCells, type Cells, cellPixels, GRID_GAP, GRID_ROW, PREVIEW_COLUMN, spanPixels } from "@/lib/home-pack";
import { ArtifactThumbnail } from "@/components/artifact-frame";
import { publishCardSafely } from "@/app/dashboard-actions";

type Loaded = { messages: ChatItem[]; requests?: ChatNode[]; messagesCursor: string | null; running?: string | null };
const SEND_EVENT = "moneo-artifact-send";
export function SendButton({ prompt, idle, label, sending }: { prompt: string; idle: string; label: string; sending: string }) {
  const [sent, setSent] = useState(false);
  return <span className="block space-y-3 text-sm text-muted-foreground">
    <span role="status" className="block">{sent ? sending : idle}</span>
    {!sent && <button type="button" onClick={() => { setSent(true); window.dispatchEvent(new CustomEvent(SEND_EVENT, { detail: prompt })); }}
      className="min-h-10 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90">{label}</button>}
  </span>;
}
export function ArtifactChat({ conversationId, initial, requests: initialRequests, end, model, messagesCursor, running: initialRunning, artifactId, artifact, home }: { conversationId: string; initial: ChatItem[]; requests: ChatNode[]; end: string | null; model: string | null; messagesCursor: string | null; running: string | null; artifactId?: string; artifact: string; home: HomeVersions }) {
  const router = useRouter();
  const search = useSearchParams();
  const [messages, setMessages] = useState(initial);
  const [requests, setRequests] = useState(initialRequests);
  const branch = useChatPath(requests, end);
  const shownEnd = useRef(branch.end);
  const show = (changes: Record<string, string | null>) => {
    const params = new URLSearchParams(search);
    for (const [name, value] of Object.entries(changes)) if (value === null) params.delete(name); else params.set(name, value);
    router.replace(`?${params}`, { scroll: false });
  };
  useEffect(() => {
    if (!branch.end || branch.end === shownEnd.current) return;
    shownEnd.current = branch.end;
    show({ branch: branch.end, v: null, cv: null });
  });
  const access = useAiAccess();
  const [older, setOlder] = useState(messagesCursor);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const prepended = useRef(false);
  const [running, setRunning] = useState(initialRunning);
  const [pending, setPending] = useState<PendingExchange | null>(null);
  const live = useRef<PendingExchange | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { if (prepended.current) { prepended.current = false; return; } if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [messages.length, pending]);
  const [request, setRequest] = useState<string>();
  const [claimFailed, setClaimFailed] = useState(false);
  const [claimAttempt, setClaimAttempt] = useState(0);
  useAppEvent<string>(SEND_EVENT, setRequest);
  useEffect(() => {
    if (!artifactId) return;
    claimFirstPrompt(artifactId).then(prompt => { setClaimFailed(false); if (prompt) setRequest(prompt); else router.refresh(); }, () => setClaimFailed(true));
  }, [artifactId, claimAttempt, router]);

  const resuming = running && !pending;
  const [unreachable, setUnreachable] = useState(false);
  usePolling(signal => fetch(`/api/conversations/${conversationId}`, { cache: "no-store", signal }).then(response => { if (!response.ok) throw new Error(); return response.json() as Promise<Loaded>; }).then(data => {
    setUnreachable(false);
    if (data.running) return;
    setMessages(current => [...current.filter(message => !data.messages.some(item => item.id === message.id)), ...data.messages]); if (data.requests) setRequests(data.requests); setRunning(null); router.refresh();
  }).catch(() => { if (!signal.aborted) setUnreachable(true); }), 3000, !!resuming);

  async function loadOlder() {
    if (!older || loadingOlder) return;
    setLoadingOlder(true); setHistoryError("");
    try {
      const response = await fetch(`/api/conversations/${conversationId}?${new URLSearchParams({ messagesBefore: older })}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load older messages. Try again.");
      const data = await response.json() as Loaded;
      prepended.current = true;
      setMessages(current => [...data.messages.filter(message => !current.some(item => item.id === message.id)), ...current]);
      setOlder(data.messagesCursor);
    } catch (cause) { setHistoryError(cause instanceof Error ? cause.message : "Could not load older messages. Try again."); }
    finally { setLoadingOlder(false); }
  }

  function onStart(_id: string, question: string, attachments: ChatAttachment[], spoken: boolean, after?: string | null) { live.current = { question, attachments, tools: [], spoken, after }; setPending(live.current); }
  function onEvent(_id: string, event: ChatStreamEvent) {
    if (!live.current) return;
    const before = live.current;
    live.current = applyChatEvent(before, event);
    setPending(live.current);
    if (event.type !== "tool" || event.state !== "done") return;
    const saved = savedVersion({ name: event.name, state: event.state, output: event.output, input: event.input });
    if (saved?.kind === "page") show({ v: String(saved.version) });
    else if (saved?.kind === "card") show({ card: saved.cardId, cv: String(saved.version) });
    else if (event.name === "remove_card") router.refresh();
  }
  function onDone(_id: string, question: string, result: (ChatAnswer & { requestId: string }) | null, attachments: ChatAttachment[]) {
    const finished = live.current ?? undefined;
    live.current = null; setPending(null); setRequest(undefined);
    if (!result) return;
    const exchange = localExchange(question, result, finished, attachments);
    setMessages(current => [...current, ...exchange.messages]);
    setRequests(current => [...current, exchange.node]);
  }

  return <div className="flex min-h-0 flex-1 flex-col">
    <div ref={scroll} aria-label="Page chat messages" className="relative min-h-0 flex-1 overflow-y-auto pr-1">
      {older && <button type="button" disabled={loadingOlder} onClick={() => void loadOlder()} className="mb-4 min-h-9 rounded-lg border border-border px-3 text-xs text-muted-foreground disabled:opacity-50">{loadingOlder ? "Loading older messages…" : "Older messages"}</button>}
      {historyError && <p role="alert" className="mb-3 text-sm text-danger">{historyError}</p>}
      {messages.length || pending || resuming ? <ChatMessages compact messages={messages} path={branch.path} onPick={branch.pick} editable models={access?.models} pending={pending ?? (resuming ? RESUMED_RUN : undefined)} toolResult={(step, key, regenerate) => <SavedVersion key={key} step={step} artifactId={artifact} home={home} regenerate={regenerate} models={access?.models ?? []} />} />
        : <p className="text-sm text-muted-foreground">Describe what to build. Ask for a Today card any time, e.g. “add this to Today as a small card”.</p>}
    </div>
    {unreachable && resuming && <p role="alert" className="text-xs text-warning">Could not check on this build. It may still be running. Moneo keeps trying.</p>}
    {claimFailed && <p role="alert" className="text-sm text-danger">Could not start your request. <button type="button" onClick={() => setClaimAttempt(count => count + 1)} className="underline">Try again</button></p>}
    <ChatForm conversationId={conversationId} selectionKey={`moneo-artifact-${conversationId}`} autoSend={request} placeholder="Change the page or a card…" parent={branch.end} model={model} persisted agent="artifacts" onStart={onStart} onEvent={onEvent} onDone={onDone} />
  </div>;
}

export function ExitFullScreen({ href }: { href: string }) {
  const router = useRouter();
  useWindowEvent("keydown", event => { if (event.key === "Escape") router.push(href); });
  return <Link href={href} autoFocus aria-label="Exit full screen" className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-border px-3 hover:bg-muted"><Minimize2 className="size-3.5" aria-hidden="true" />Exit</Link>;
}
export function PendingSubmit({ className, children, ...props }: ComponentProps<"button">) {
  const { pending } = useFormStatus();
  return <button {...props} type="submit" disabled={pending} aria-busy={pending} className={`${className ?? ""} disabled:opacity-50`}>{children}</button>;
}
export function RenameArtifact({ id, title }: { id: string; title: string }) {
  return <details key={title} className="text-xs text-muted-foreground">
    <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 hover:text-foreground [&::-webkit-details-marker]:hidden"><Pencil className="size-3" aria-hidden="true" />Rename</summary>
    <SafeForm action={renameArtifactSafely} className="mt-1 flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="sr-only" htmlFor="artifact-title">Page title</label>
      <input id="artifact-title" name="title" defaultValue={title} required maxLength={120} className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground" />
      <button type="submit" className="min-h-8 rounded-lg border border-border px-3 hover:bg-muted">Save</button>
    </SafeForm>
  </details>;
}

const PHONE_COLUMNS = 4;
const PHONE_BELOW = 480;
const same = (a: Cells, b: Cells) => a.w === b.w && a.h === b.h;
const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));
const STEPS: Partial<Record<string, [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const notSaved = () => ({ error: "The new size could not be saved; try again" });
const line = "color-mix(in oklab, var(--color-border) 30%, transparent)";
type Props = { cardId: string; version: number; label: string; suggested: Cells; original: Cells; home: Cells | null; children: ReactNode };
export function CardResizer({ cardId, version, label, suggested, original, home, children }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState<Cells | null>(null);
  const [held, setHeld] = useState<Cells | null>(null);
  const [saving, setSaving] = useState<Cells | null>(null);
  const [fit, setFit] = useState<WidgetFit>({});
  const onFit = useCallback((next: WidgetFit) => setFit(current => current.smallest === next.smallest && current.hint === next.hint ? current : next), []);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter(), pathname = usePathname(), search = useSearchParams();
  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    const read = () => setWidth(element.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const phone = width > 0 && width < PHONE_BELOW;
  const columns = phone ? PHONE_COLUMNS : HOME_COLUMNS;
  const column = phone ? (width - GRID_GAP * (columns - 1)) / columns : PREVIEW_COLUMN.desktop;
  const least: Cells = { w: CARD_SMALLEST.w, h: Math.max(CARD_SMALLEST.h, fit.smallest ?? CARD_SMALLEST.h) };
  const wanted = dragging ?? held ?? (pending ? saving : null) ?? suggested;
  const shown = { w: wanted.w, h: Math.max(wanted.h, least.h) };

  function save(next: Cells) {
    if (same(next, suggested)) return;
    setError(null);
    setSaving(next);
    start(async () => {
      const result = await resizeCardVersion(cardId, version, next).catch(notSaved);
      if ("error" in result) return setError(result.error);
      const query = new URLSearchParams(search);
      query.set("card", cardId);
      query.set("cv", String(result.version));
      router.replace(`${pathname}?${query}`, { scroll: false });
    });
  }
  function startResize(event: ReactPointerEvent<HTMLElement>) {
    const handle = event.currentTarget, node = handle.parentElement;
    if (!node || event.button !== 0 || phone || pending) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX, startY = event.clientY, boxWidth = node.offsetWidth, boxHeight = node.offsetHeight, from = shown;
    let cells = from;
    setDragging(cells);
    const move = (moved: PointerEvent) => {
      const next = { w: clamp(Math.round((boxWidth + moved.clientX - startX + GRID_GAP) / (column + GRID_GAP)), least.w, HOME_COLUMNS),
        h: clamp(Math.round((boxHeight + moved.clientY - startY + GRID_GAP) / (GRID_ROW + GRID_GAP)), least.h, Math.max(least.h, HOME_ROWS)) };
      if (same(next, cells)) return;
      cells = next;
      setDragging(cells);
    };
    const end = (ended: PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      setDragging(null);
      if (ended.type !== "pointercancel" && !same(cells, from)) save(cells);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end, { once: true });
    handle.addEventListener("pointercancel", end, { once: true });
  }
  function resizeKey(event: KeyboardEvent) {
    if (event.key === "Enter") return commitHeld();
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    if (pending) return;
    setHeld({ w: clamp(shown.w + step[0], least.w, HOME_COLUMNS), h: clamp(shown.h + step[1], least.h, Math.max(least.h, HOME_ROWS)) });
  }
  function commitHeld() {
    if (!held) return;
    setHeld(null);
    save(held);
  }

  const reset = same(suggested, original) ? undefined : () => save(original);
  const guides = { width: spanPixels(HOME_COLUMNS, column), minHeight: cellPixels(shown.h + 2),
    backgroundImage: `repeating-linear-gradient(to right, transparent 0 ${column}px, ${line} ${column}px ${column + GRID_GAP}px), repeating-linear-gradient(to bottom, transparent 0 ${GRID_ROW}px, ${line} ${GRID_ROW}px ${GRID_ROW + GRID_GAP}px)` };
  const status = pending ? `Saving ${cellsLabel(shown)}…` : error;
  return <div className="flex min-w-0 flex-col gap-3">
    <div role="group" aria-label={`Size of ${label}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-3 py-2 text-xs">
      <span className="font-mono text-foreground">{cellsLabel(phone ? phoneCells(shown) : shown)}{phone ? " on a phone" : ""}{shown.w <= least.w && shown.h <= least.h ? " · smallest" : ""}</span>
      <span className="text-muted-foreground">{same(shown, original) ? "Suggested size" : `Suggested ${cellsLabel(original)}`}{home && !same(home, shown) ? ` · Today shows it at ${cellsLabel(home)}` : ""}</span>
      {fit.hint && <span className="min-w-0 truncate text-muted-foreground">{fit.hint}</span>}
      <button type="button" disabled={!reset || pending} onClick={reset} className="ml-auto inline-flex min-h-8 items-center gap-1 rounded-lg px-2 font-medium hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent">
        <RotateCcw className="size-3.5" aria-hidden="true" />Reset to suggested</button>
      {status && <p role="status" className="basis-full text-muted-foreground">{status}</p>}
    </div>
    <div ref={area} className="min-w-0 overflow-x-auto pb-1">
      <div style={phone ? undefined : guides}>
      <div className={`relative w-fit max-w-full ${dragging ? "rounded-xl outline-2 outline-brand" : ""}`}>
        <CardCells label={label} cells={phone ? phoneCells(shown) : shown} column={column} defaults={original} onFit={onFit} resetSize={reset}>{children}</CardCells>
        {!phone && <button type="button" aria-label={`Resize ${label}, now ${cellsLabel(shown)}`} title="Drag to resize, or use the arrow keys. Saves a new version." aria-disabled={pending}
          onPointerDown={startResize} onKeyDown={resizeKey} onKeyUp={event => { if (STEPS[event.key]) commitHeld(); }} onBlur={commitHeld}
          className="absolute right-0 bottom-0 z-30 flex size-6 cursor-nwse-resize touch-none items-end justify-end rounded-br-xl p-1 aria-disabled:opacity-40">
          <span aria-hidden="true" className="size-3 border-r-2 border-b-2 border-muted-foreground/70 hover:border-brand" /></button>}
      </div>
      </div>
    </div>
  </div>;
}

export type HomeVersions = Record<string, number | null>;
type Saved = ({ kind: "page" } | { kind: "card"; cardId: string; title: string }) & { version: number; model?: string };
const field = (output: string, name: string, pattern: string) => output.match(new RegExp(String.raw`"${name}":\s*${pattern}`))?.[1];
function savedVersion(step: ToolStep): Saved | null {
  if (step.state !== "done" || !step.output || !field(step.output, "saved", "(true)")) return null;
  const model = field(step.output, "model", '"([^"]+)"');
  if (step.name === "write_page") {
    const version = Number(field(step.output, "pageVersion", "(\\d+)"));
    return version ? { kind: "page", version, model } : null;
  }
  if (step.name !== "write_card" && step.name !== "card_preset" && step.name !== "resize_card") return null;
  const cardId = field(step.output, "cardId", '"([0-9a-f-]{36})"');
  const version = Number(field(step.output, "version", "(\\d+)"));
  const title = (step.input as { title?: unknown } | undefined)?.title ?? field(step.output, "title", '"([^"]+)"');
  return cardId && version ? { kind: "card", cardId, version, model, title: typeof title === "string" ? title : "Card" } : null;
}
const item = "mt-2 flex items-center gap-3 rounded-xl border border-border bg-card p-2 text-xs";
const action = "inline-flex min-h-8 items-center gap-1 rounded-lg px-2.5 font-medium";
const retry = "flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground lg:size-8";
function SavedVersion({ step, artifactId, home, regenerate, models }: { step: ToolStep; artifactId: string; home: HomeVersions; regenerate: Resend | null; models: string[] }) {
  const search = useSearchParams();
  const saved = savedVersion(step);
  if (!saved) return null;
  const branch = search.get("branch");
  const open = (query: Record<string, string>) => `/ai/library/${artifactId}?${new URLSearchParams({ ...branch && { branch }, ...query })}`;
  const again = regenerate && <span className="flex shrink-0 items-center"><RegenerateButtons regenerate={regenerate} models={models} label={`Retry this ${saved.kind}`} className={retry} /></span>;
  const by = saved.model && <span className="block truncate text-muted-foreground"><span className="sr-only">Written by </span>{saved.model}</span>;
  if (saved.kind === "page") return <div className={item}>
    <span className="w-24 shrink-0 overflow-hidden rounded-md border border-border"><ArtifactThumbnail src={`/ai/library/${artifactId}/frame?v=${saved.version}`} title={`Page version ${saved.version}`} /></span>
    <span className="min-w-0 flex-1"><span className="block font-medium text-foreground">Page v{saved.version}</span>{by}</span>
    {again}
    <Link href={open({ tab: "page", v: String(saved.version) })} className={`${action} border border-border hover:bg-muted`}>Open</Link>
  </div>;
  const shown = home[saved.cardId];
  const onHome = shown !== undefined && shown !== null;
  return <div className={item}>
    <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><LayoutDashboard className="size-4" aria-hidden="true" /></span>
    <span className="min-w-0 flex-1"><span className="block truncate font-medium text-foreground">{saved.title}</span><span className="text-muted-foreground">Card v{saved.version}</span>{by}</span>
    {again}
    <Link href={open({ tab: "cards", card: saved.cardId, cv: String(saved.version) })} className={`${action} border border-border hover:bg-muted`}>Open</Link>
    {shown === saved.version ? <span className={`${action}`}><Check className="size-3.5" aria-hidden="true" />On Today</span>
      : <SafeForm action={publishCardSafely}><input type="hidden" name="id" value={saved.cardId} /><input type="hidden" name="version" value={saved.version} /><input type="hidden" name="shown" value={shown ?? ""} />
        <PendingSubmit className={`${action} bg-primary text-primary-foreground hover:opacity-90`}>{onHome ? <><RefreshCw className="size-3.5" aria-hidden="true" />Update on Today</> : <><HousePlus className="size-3.5" aria-hidden="true" />Add to Today</>}</PendingSubmit></SafeForm>}
  </div>;
}
