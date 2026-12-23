"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useChatRequest } from "@/lib/ai/use-chat-request";
import { useFollowOutput } from "@/lib/use-follow-output";
import { SquarePen, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useChatQueue } from "@/lib/ai/use-chat-queue";
import { usePolling } from "@/lib/use-polling";
import { useTimeout } from "@/lib/use-timeout";
import { ChatComposer, withSpoken } from "./chat-composer";
import { VOICE_CONTEXT } from "@/lib/ai/voice-context";
import { useChatAttachments } from "@/lib/ai/use-chat-attachments";
import { ATTACHMENT_ONLY_MESSAGE, type ChatAttachment } from "@/lib/ai/chat-attachments";
import { ChatQueue } from "./chat-queue";
import { ChatMessages, DRAFT_EVENT, RESUMED_RUN, applyChatEvent, localExchange, type ChatItem, type PendingExchange } from "./chat-messages";
import { useChatPath } from "@/lib/ai/use-chat-path";
import type { ChatNode } from "@/lib/ai/chat-tree";
import { selectConversation } from "@/lib/ai/selected-conversation";
import type { AskSeed } from "./ask-about";

export function AiPanelDialog({ open, onClose, seed }: { open: boolean; onClose: () => void; seed?: (AskSeed & { nonce: number }) | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (!open) { panel.close(); return; }
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const covering = matchMedia("(max-width: 1023px)");
    const present = () => {
      panel.close();
      if (covering.matches) panel.showModal();
      else panel.show();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog:modal:not(#moneo-ai-panel)")) return;
      event.preventDefault();
      close.current();
    };
    present();
    covering.addEventListener("change", present);
    document.addEventListener("keydown", escape);
    return () => {
      covering.removeEventListener("change", present);
      document.removeEventListener("keydown", escape);
      panel.close();
      opener?.focus();
    };
  }, [open]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [about, setAbout] = useState<AskSeed["about"] | null>(null);
  const [seenSeed, setSeenSeed] = useState<number | null>(null);
  if (seed && seed.nonce !== seenSeed) { setSeenSeed(seed.nonce); setQuestion(seed.question); setAbout(seed.about ?? null); }
  const [pending, setPending] = useState<PendingExchange | null>(null);
  const [history, setHistory] = useState<ChatItem[]>([]);
  const [requests, setRequests] = useState<ChatNode[]>([]);
  const branch = useChatPath(requests);
  const [older, setOlder] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [selectionKey, setSelectionKey] = useState("");
  const generation = useRef(0);
  const pathname = usePathname();
  const router = useRouter();
  const load = useCallback(async (cursor?: string) => {
    const run = ++generation.current;
    setLoading(true); setHistoryError("");
    try {
      const response = await fetch(`/api/conversations${cursor ? `?messagesBefore=${encodeURIComponent(cursor)}` : ""}`, { cache: "no-store" });
      const result = await response.json();
      if (run !== generation.current) return;
      if (result.selectionKey) setSelectionKey(result.selectionKey);
      if (!response.ok) throw new Error(result.error ?? "Could not load conversation");
      setConversationId(result.selected?.id ?? null);
      selectConversation(result.selectionKey, result.selected?.id ?? "new", false);
      setHistory(current => cursor ? [...result.messages, ...current] : result.messages);
      if (!cursor) setRequests(result.requests ?? []);
      setOlder(result.messagesCursor);
      if (!cursor) setRunning(Boolean(result.running));
    } catch (cause) {
      if (run === generation.current) setHistoryError(cause instanceof Error ? cause.message : "Could not load conversation");
    } finally { if (run === generation.current) setLoading(false); }
  }, []);
  useTimeout(() => { void load(); }, open ? 0 : null);
  useEffect(() => {
    if (!open) return;
    const changed = () => { void load(); };
    window.addEventListener("moneo-conversation-change", changed);
    const counter = generation;
    return () => { ++counter.current; window.removeEventListener("moneo-conversation-change", changed); };
  }, [open, load]);
  const end = useRef<HTMLDivElement>(null);
  const followOutput = useFollowOutput(end, [history.length, pending]);
  const chat = useChatRequest();
  const files = useChatAttachments();
  const { send, cancel, busy, error, status } = chat;
  usePolling(signal => fetch(`/api/conversations/${conversationId}`, { cache: "no-store", signal }).then(response => response.json())
    .then(result => { if (!result.running) void load(); }), 3000, open && running && !busy && !!conversationId);
  useEffect(() => {
    const draft = (event: Event) => { const detail = (event as CustomEvent<{ prompt?: string; compact: boolean }>).detail; if (detail.compact && detail.prompt) { setQuestion(detail.prompt); document.getElementById("panel-question")?.focus(); } };
    window.addEventListener(DRAFT_EVENT, draft);
    return () => window.removeEventListener(DRAFT_EVENT, draft);
  }, []);

  function ask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((!question.trim() && !files.ready.length) || loading || historyError) return;
    if (busy) { if (files.items.length) return; enqueue(question); setQuestion(""); return; }
    void sendMessage(question, false, files.ready);
  }

  function sendSpoken(text: string) {
    const typed = withSpoken(question, text);
    if (files.uploading || files.items.some(item => item.error) || (busy && files.items.length) || loading || historyError) { setQuestion(typed); document.getElementById("panel-question")?.focus(); return; }
    if (busy) { enqueue(typed); setQuestion(""); return; }
    void sendMessage(typed, false, files.ready, true);
  }

  async function sendMessage(typed: string, queued = false, attachments: ChatAttachment[] = [], spoken = false) {
    if (busy || loading || historyError) return;
    const question = typed.trim() || ATTACHMENT_ONLY_MESSAGE;
    const id = conversationId ?? crypto.randomUUID();
    setConversationId(id);
    followOutput();
    const context = { path: window.location.pathname + window.location.search, ...(about ? { about } : {}), ...(spoken && VOICE_CONTEXT) };
    const selectionGeneration = generation.current;
    let live: PendingExchange = { question, attachments, tools: [], spoken };
    setPending(live);
    if (!queued) { setQuestion(""); files.clear(); }
    const parent = !queued && conversationId ? branch.end : null;
    const result = await send({ conversationId: id, message: question, context, ...(parent && { parent }), ...(attachments.length && { attachments }) }, event => { live = applyChatEvent(live, withSteers(event)); setPending(live); });
    setPending(null);
    if (result && selectionGeneration === generation.current) {
      selectConversation(selectionKey, id);
      const exchange = localExchange(question, result, live, attachments);
      setHistory(current => [...current, ...exchange.messages]);
      setRequests(current => [...current, exchange.node]);
      setAbout(null);
      if (pathname === "/ai") { router.push(`/ai?conversation=${id}`); router.refresh(); }
    } else if (!result && !queued) { setQuestion(current => current || typed); files.restore(attachments); }
  }

  function startQueued(message: string) {
    if (busy || loading || historyError) return false;
    void sendMessage(message, true);
    return true;
  }
  const { queue, enqueue, remove, steer, withSteers, canSteer } = useChatQueue(chat, conversationId ?? "", startQueued);
  const [sentSeed, setSentSeed] = useState<number | null>(null);
  useTimeout(() => {
    if (!seed) return;
    setSentSeed(seed.nonce);
    if (busy) { enqueue(seed.question); setQuestion(""); } else void sendMessage(seed.question);
  }, open && seed?.send && seed.nonce !== sentSeed && selectionKey && !loading && !historyError ? 60 : null, seed?.nonce);

  return <dialog ref={dialog} id="moneo-ai-panel" aria-label="AI assistant" onCancel={event => { event.preventDefault(); onClose(); }} className="fixed inset-y-0 right-0 left-auto z-40 m-0 h-dvh max-h-none w-full max-w-md bg-background p-0 text-foreground lg:inset-y-2 lg:right-2 lg:h-[calc(100dvh-1rem)] lg:w-110 lg:overflow-hidden lg:rounded-2xl lg:border lg:border-border">
    <div className="flex h-full flex-col">
      <header className="flex flex-row-reverse items-center gap-1 border-b border-border px-3 py-2.5 max-lg:pt-[calc(0.625rem+env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Close AI assistant" className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-4" aria-hidden="true" /></button>
        <button type="button" disabled={busy || !selectionKey} onClick={() => { selectConversation(selectionKey, "new"); setQuestion(""); if (pathname === "/ai") { router.push("/ai?conversation=new"); router.refresh(); } }} className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"><SquarePen className="size-4" aria-hidden="true" />New chat</button>
        <h2 className="mr-auto pl-2 text-base font-semibold">Ask Moneo</h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5">
        {historyError && <div role="alert" className="text-sm"><p>{historyError}</p><button type="button" onClick={() => void load()} className="mt-2 underline">Try again</button></div>}
        {loading && <p role="status" className="text-sm text-muted-foreground">Loading conversation...</p>}
        {older && !historyError && <button type="button" disabled={loading || busy} onClick={() => void load(older)} className="mx-auto mb-4 block text-sm text-muted-foreground hover:text-foreground">Older messages</button>}
        {!historyError && <ChatMessages compact messages={history} path={branch.path} onPick={branch.pick} pending={pending ?? (running && !busy ? RESUMED_RUN : null)} />}
        <div ref={end} />
        {!history.length && !pending && !historyError && !loading && <div className="flex h-full flex-col items-center justify-center text-center"><h3 className="text-lg font-semibold">How can I help with your money?</h3><p className="mt-1 text-sm text-muted-foreground">Ask about this page, a transaction or a balance.</p><div className="mt-5 flex flex-wrap justify-center gap-2">{["What changed in my spending last month?", "Create a spending chart"].map(prompt => <button key={prompt} type="button" onClick={() => { setQuestion(prompt); document.getElementById("panel-question")?.focus(); }} className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{prompt}</button>)}</div></div>}
      </div>
      <div className="px-3 pb-3 max-lg:pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        {about && <p className="mb-2 flex items-center gap-2 px-2 text-xs text-muted-foreground">About: <span className="min-w-0 truncate rounded bg-muted px-1.5 py-0.5 text-foreground">{about.label}</span><button type="button" onClick={() => setAbout(null)} aria-label="Remove context" className="hover:text-foreground"><X className="size-3" aria-hidden="true" /></button></p>}
        <ChatQueue items={queue} canSteer={canSteer} onSteer={item => void steer(item)} onRemove={remove} />
        <ChatComposer compact id="panel-question" label="Question" value={question} onChange={setQuestion} onSubmit={ask} onStop={() => void cancel()} busy={busy} disabled={loading || !!historyError} placeholder="Ask about this page…" busyText="Request running · waiting for response" attachments={files} voice={{ onSend: sendSpoken }} />
        {error && <p role="alert" className="mt-2 px-2 text-sm text-danger">{error}</p>}
        {status === "canceled" && <p role="status" className="mt-2 px-2 text-sm text-muted-foreground">Canceled. Completed edits remain in transaction history.</p>}
        <Link href={historyError ? "/ai" : `/ai?conversation=${conversationId ?? "new"}`} onClick={onClose} className="mt-2 block text-center text-xs text-muted-foreground hover:text-foreground">Continue in AI workspace ↗</Link>
      </div>
    </div>
  </dialog>;
}
