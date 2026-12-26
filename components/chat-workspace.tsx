"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import { VoiceInput, ModelPicker } from "./voice-input";
import { useFollowOutput } from "@/lib/use-follow-output";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, ChevronLeft, Copy, Menu, MoreHorizontal, Pencil, Phone, RefreshCw, RotateCcw, Search, ShieldCheck, SquarePen, Trash2, X, ArrowUp, FileText, LoaderCircle, Paperclip, Square, ChartNoAxesColumn, LayoutDashboard, Paintbrush, PencilLine, ScanSearch, Telescope, ChevronRight, ListChecks, Mic, CornerDownRight } from "lucide-react";
import { iconButton, Empty, PageHeader, quietAction, outlineButton } from "@/components/ui/page";
import { threadGroups, type ChatNode, type ChatAttachment, ATTACHMENT_ACCEPT, ATTACHMENT_HINT, MAX_ATTACHMENTS, MAX_ATTACHMENT_LABEL, ATTACHMENT_ONLY_MESSAGE, answerPick, questionPick, type PathStep } from "@/lib/ai/chat-tree";
import { DetailsMenu, useDismissDetails } from "./app-shell";
import { useChatPath, ConversationSelection, type ChatAnswer, type ChatStreamEvent, type ChatAttachments, selectConversation, useChatRequest, useChatQueue, useChatAttachments, type QueuedMessage } from "@/lib/ai/use-chat-request";
import { usePolling, useDelay, useAppEvent } from "@/lib/use-polling";
import { useAiAccess } from "@/lib/ai/use-ai-access";
import { VOICE_CALL_TITLE, VOICE_CONTEXT, withSpoken } from "@/lib/utils";
import type { HistoryThread, HistoryMessage, FollowUp } from "@/lib/ai/conversation-history";
import { IouCard } from "./decision-card";
import type { CallCard } from "@/lib/ai/voice-call";

const VoiceCall = dynamic(() => import("./voice-call").then(module => module.VoiceCall), { ssr: false });
const VoiceKey = dynamic(() => import("@/components/ui/drawer").then(module => module.VoiceKey), { ssr: false });
type Entry = { conversation: HistoryThread; messages: ChatItem[]; requests: ChatNode[]; cursor: string | null; running?: string | null };
type Loaded = { selected: HistoryThread; messages: ChatItem[]; requests?: ChatNode[]; messagesCursor: string | null; running?: string | null };
type SearchPage = { threads: HistoryThread[]; threadsCursor: string | null; total: number };
type ChatWorkspaceInitial = { threads: HistoryThread[]; threadsCursor: string | null; selected: HistoryThread | null; messages: ChatItem[]; requests: ChatNode[]; messagesCursor: string | null; running?: string | null };
const NO_REQUESTS: ChatNode[] = [];
async function json<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, { cache: "no-store", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Request failed. Try again.");
  return body as T;
}
const seed = (initial: ChatWorkspaceInitial): Record<string, Entry> => initial.selected ? { [initial.selected.id]: { conversation: initial.selected, messages: initial.messages, requests: initial.requests, cursor: initial.messagesCursor, running: initial.running } } : {};
const loaded = (data: Loaded): Entry => ({ conversation: data.selected, messages: data.messages, requests: data.requests ?? [], cursor: data.messagesCursor, running: data.running });
function omit<T>(record: Record<string, T>, key: string) { const next = { ...record }; delete next[key]; return next; }
const href = (id: string) => `/ai?conversation=${id}`;
const fetchEntry = (id: string) => json<Loaded>(`/api/conversations/${id}`);
export function ChatWorkspace({ initial, newConversationId, selectionKey, locale, timezone, today, reads }: { initial: ChatWorkspaceInitial; newConversationId: string; selectionKey: string; locale: string; timezone: string; today: string; reads: string }) {
  const router = useRouter();
  const [seen, setSeen] = useState(initial);
  const [threads, setThreads] = useState(initial.threads);
  const [threadsCursor, setThreadsCursor] = useState(initial.threadsCursor);
  const [entries, setEntries] = useState(() => seed(initial));
  if (seen !== initial) { setSeen(initial); setThreads(initial.threads); setThreadsCursor(initial.threadsCursor); setEntries(current => ({ ...current, ...seed(initial) })); }
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Record<string, PendingExchange>>({});
  const [draftId, setDraftId] = useState(newConversationId);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchPage | null>(null);
  const results = search?.threads ?? null;
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loading = useRef(new Set<string>());
  const menu = useRef<HTMLDetailsElement>(null);
  useDismissDetails(menu);
  const [searching, setSearching] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const params = useSearchParams();
  const param = params.get("conversation");
  const autoCall = params.get("call") === "1";
  const [calling, setCalling] = useState(autoCall);
  const access = useAiAccess();
  const callBlocked = calling && access?.voice === false;
  useEffect(() => {
    if (!autoCall) return;
    const url = new URL(window.location.href); url.searchParams.delete("call"); window.history.replaceState(null, "", url);
  }, [autoCall]);
  const selectedId = param === "new" ? null : param ?? initial.selected?.id ?? null;
  const activeId = selectedId ?? draftId;
  const entry = entries[activeId];
  const active = pending[activeId];
  const branch = useChatPath(entry?.requests ?? NO_REQUESTS);

  function load(id: string) {
    if (entries[id] || errors[id] || loading.current.has(id)) return;
    loading.current.add(id);
    json<Loaded>(`/api/conversations/${id}`)
      .then(data => { setEntries(current => current[id] ? current : { ...current, [id]: loaded(data) }); setErrors(current => omit(current, id)); })
      .catch(cause => setErrors(current => ({ ...current, [id]: cause.message })))
      .finally(() => loading.current.delete(id));
  }
  const latest = useRef({ selectedId, draftId });
  useEffect(() => { latest.current = { selectedId, draftId }; if (selectedId) load(selectedId); });
  const followOutput = useFollowOutput(end, [entry?.messages.length, active], activeId);
  const resuming = entry?.running && !active ? activeId : null;
  usePolling(signal => json<Loaded>(`/api/conversations/${resuming}`, { signal })
    .then(data => { if (!data.running) { setEntries(current => ({ ...current, [resuming!]: loaded(data) })); retitle(resuming!, data.selected.title); } }), 3000, !!resuming);

  const waitingOnCall = entry?.messages.some(item => item.call && (item.call.summaryStatus === "pending" || item.call.unfinished.some(task => task.status === "running"))) ? activeId : null;
  const tries = useRef(0);
  useEffect(() => { tries.current = 0; }, [waitingOnCall]);
  usePolling(signal => ++tries.current > 60 ? undefined : json<Loaded>(`/api/conversations/${waitingOnCall}`, { signal }).then(data => { setEntries(current => ({ ...current, [waitingOnCall!]: loaded(data) })); retitle(waitingOnCall!, data.selected.title); }), 3000, !!waitingOnCall);

  const [later, cancelLater] = useDelay();
  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    const controller = new AbortController();
    later(() => json<SearchPage>(`/api/conversations?${new URLSearchParams({ view: "threads", q })}`, { signal: controller.signal })
      .then(data => { setSearch(data); setSearching(false); }).catch(cause => { if (!controller.signal.aborted) { setSearch(null); setSearching(false); setNotice(cause.message); } }), 250);
    return () => { cancelLater(); controller.abort(); };
  }, [query, later, cancelLater]);

  function open(event: React.MouseEvent, id: string | null) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    if (menu.current) menu.current.open = false;
    if (id === null) { if (entries[draftId] || pending[draftId]) setDraftId(crypto.randomUUID()); window.history.pushState(null, "", href("new")); return; }
    load(id);
    if (id !== selectedId) window.history.pushState(null, "", href(id));
  }

  async function olderThreads() {
    if (!threadsCursor) return;
    setBusy(true);
    try {
      const data = await json<{ threads: HistoryThread[]; threadsCursor: string | null }>(`/api/conversations?${new URLSearchParams({ view: "threads", threadsBefore: threadsCursor })}`);
      setThreads(current => [...current, ...data.threads.filter(thread => !current.some(item => item.id === thread.id))]);
      setThreadsCursor(data.threadsCursor);
    } catch (cause) { setNotice((cause as Error).message); } finally { setBusy(false); }
  }

  async function olderMatches() {
    if (!search?.threadsCursor) return;
    const q = query.trim();
    setBusy(true);
    try {
      const data = await json<SearchPage>(`/api/conversations?${new URLSearchParams({ view: "threads", q, threadsBefore: search.threadsCursor })}`);
      setSearch(current => current && q === query.trim() ? { ...data, threads: [...current.threads, ...data.threads.filter(thread => !current.threads.some(item => item.id === thread.id))] } : current);
    } catch (cause) { setNotice((cause as Error).message); } finally { setBusy(false); }
  }

  async function olderMessages() {
    if (!entry?.cursor) return;
    const id = activeId, cursor = entry.cursor;
    setBusy(true);
    try {
      const data = await json<{ messages: ChatItem[]; messagesCursor: string | null }>(`/api/conversations/${id}?${new URLSearchParams({ messagesBefore: cursor })}`);
      setEntries(current => current[id] ? { ...current, [id]: { ...current[id], messages: [...data.messages, ...current[id].messages], cursor: data.messagesCursor } } : current);
    } catch (cause) { setNotice((cause as Error).message); } finally { setBusy(false); }
  }

  function retitle(id: string, title: string) {
    const rename = (list: HistoryThread[]) => list.map(thread => thread.id === id ? { ...thread, title } : thread);
    setThreads(rename); setSearch(current => current && { ...current, threads: rename(current.threads) });
    setEntries(current => current[id] ? { ...current, [id]: { ...current[id], conversation: { ...current[id].conversation, title } } } : current);
  }
  async function rename(event: React.FormEvent<HTMLFormElement>, thread: HistoryThread) {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget).get("title") ?? "").trim();
    setEditing(null);
    if (!title || title === thread.title) return;
    retitle(thread.id, title);
    try { await json(`/api/conversations/${thread.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) }); }
    catch (cause) { retitle(thread.id, thread.title); setNotice((cause as Error).message); }
  }
  async function regenerate(thread: HistoryThread) {
    try { retitle(thread.id, (await json<{ title: string }>(`/api/conversations/${thread.id}/title`, { method: "POST" })).title); }
    catch (cause) { setNotice((cause as Error).message); }
  }
  async function remove(thread: HistoryThread) {
    if (!window.confirm(`Delete “${thread.title}”? Changes it made stay.`)) return;
    try {
      await json(`/api/conversations/${thread.id}`, { method: "DELETE" });
      const keep = (list: HistoryThread[]) => list.filter(item => item.id !== thread.id);
      setThreads(keep); setSearch(current => current && { ...current, threads: keep(current.threads), total: current.total - (current.threads.some(item => item.id === thread.id) ? 1 : 0) });
      setEntries(current => omit(current, thread.id));
      if (thread.id === selectedId) window.history.pushState(null, "", href("new"));
    } catch (cause) { setNotice((cause as Error).message); }
  }

  const live = useRef<Record<string, PendingExchange>>({});
  function onStart(id: string, question: string, attachments: ChatAttachment[], spoken: boolean, after?: string | null) { followOutput(); live.current[id] = { question, attachments, tools: [], spoken, after }; setPending(current => ({ ...current, [id]: live.current[id] })); }
  const written = useRef<Record<string, string>>({});
  function onEvent(id: string, event: ChatStreamEvent) {
    if (event.type === "title") { written.current[id] = event.title; retitle(id, event.title); return; }
    if (!live.current[id]) return;
    const next = live.current[id] = applyChatEvent(live.current[id], event);
    setPending(current => current[id] ? { ...current, [id]: next } : current);
  }
  function onDone(id: string, question: string, answered: ChatAnswer | null, attachments: ChatAttachment[], standIn = question.trim().slice(0, 80)) {
    const finished = live.current[id];
    delete live.current[id];
    setPending(current => omit(current, id));
    const requestId = answered?.requestId;
    if (!answered || !requestId) return;
    const result = { ...answered, requestId };
    const conversation = { id, title: written.current[id] ?? standIn, created_at: new Date().toISOString() };
    const { messages: exchange, node } = localExchange(question, result, finished, attachments);
    setEntries(current => ({ ...current, [id]: current[id] ? { ...current[id], messages: [...current[id].messages, ...exchange], requests: [...current[id].requests, node] } : { conversation, messages: exchange, requests: [node], cursor: null } }));
    setThreads(current => current.some(thread => thread.id === id) ? current : [conversation, ...current]);
    if (latest.current.selectedId === null && latest.current.draftId === id) window.history.replaceState(null, "", href(id));
  }

  async function callEnded(id: string) {
    try {
      const data = await fetchEntry(id);
      setEntries(current => ({ ...current, [id]: loaded(data) }));
      setThreads(current => current.some(thread => thread.id === id) ? current : [data.selected, ...current]);
      retitle(id, data.selected.title);
      if (latest.current.selectedId === null && latest.current.draftId === id) window.history.replaceState(null, "", href(id));
    } catch (cause) { setNotice((cause as Error).message); }
  }

  const title = entry?.conversation.title ?? threads.find(thread => thread.id === selectedId)?.title ?? (selectedId ? "" : "New chat");
  const list = results ?? threads;
  const rowAction = "flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted lg:pointer-fine:min-h-8";
  const row = (prefix: string, thread: HistoryThread) => editing === thread.id
    ? <form key={thread.id} onSubmit={event => void rename(event, thread)} className="flex items-center gap-0.5">
      <label className="sr-only" htmlFor={`${prefix}-rename-${thread.id}`}>Chat title</label>
      <input id={`${prefix}-rename-${thread.id}`} name="title" defaultValue={thread.title} maxLength={120} autoFocus required onKeyDown={event => { if (event.key === "Escape") setEditing(null); }} className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-card px-2.5 text-[13px]" />
      <button aria-label="Save title" className={iconButton}><Check className="size-4" aria-hidden="true" /></button>
      <button type="button" aria-label="Cancel rename" onClick={() => setEditing(null)} className={iconButton}><X className="size-4" aria-hidden="true" /></button>
    </form>
    : <div key={thread.id} className={`group flex items-center rounded-lg ${selectedId === thread.id ? "bg-muted" : "hover:bg-muted/60"}`}>
      <Link href={href(thread.id)} prefetch={false} title={thread.title} onClick={event => open(event, thread.id)} onPointerEnter={() => load(thread.id)} onFocus={() => load(thread.id)} aria-current={selectedId === thread.id ? "page" : undefined}
        className={`min-w-0 flex-1 truncate px-2.5 py-2.5 text-[13px] lg:py-1.5 ${selectedId === thread.id ? "font-medium text-foreground" : "text-foreground/80 group-hover:text-foreground"}`}>{thread.title}{pending[thread.id] && <span className="sr-only"> (answering)</span>}</Link>
      <DetailsMenu label={`Actions for ${thread.title}`} summary={<MoreHorizontal className="size-4" aria-hidden="true" />}
        className="relative shrink-0 lg:pointer-fine:opacity-0 lg:pointer-fine:group-hover:opacity-100 lg:pointer-fine:group-focus-within:opacity-100 lg:pointer-fine:open:opacity-100"
        summaryClassName="flex size-10 items-center justify-center rounded-md text-muted-foreground hover:text-foreground lg:pointer-fine:size-8"
        panelClassName="absolute right-1 top-full z-30 mt-1 grid w-40 gap-0.5 rounded-lg border border-border bg-card p-1 text-[13px] shadow-lg">
        <button type="button" onClick={() => setEditing(thread.id)} className={rowAction}><Pencil className="size-3.5" aria-hidden="true" />Rename</button>
        <button type="button" onClick={() => void regenerate(thread)} className={rowAction}><RefreshCw className="size-3.5" aria-hidden="true" />New title</button>
        <button type="button" onClick={() => void remove(thread)} className={`${rowAction} text-danger`}><Trash2 className="size-3.5" aria-hidden="true" />Delete</button>
      </DetailsMenu>
    </div>;
  const sidebar = (prefix: string) => <>
    <div className="flex items-center gap-1">
      <label className="relative min-w-0 flex-1"><span className="sr-only">Search chats</span><Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input id={`${prefix}-search`} type="search" value={query} onChange={event => { setQuery(event.target.value); setSearching(!!event.target.value.trim()); if (!event.target.value.trim()) setSearch(null); }} maxLength={100} placeholder="Search chats" className="h-10 w-full rounded-lg bg-muted/60 pl-8 pr-2 text-[13px] placeholder:text-muted-foreground focus:bg-muted focus:outline-none lg:h-8" /></label>
      <Link href={href("new")} onClick={event => open(event, null)} aria-label="New chat" title="New chat" className={iconButton}><SquarePen className="size-4" aria-hidden="true" /></Link>
    </div>
    <nav aria-label="Conversations" aria-busy={searching} className={`mt-4 space-y-5 ${searching ? "opacity-60" : ""}`}>
      {!searching && results && !results.length && <p className="px-2.5 text-[13px] text-muted-foreground">No chats found</p>}
      {(results ? [{ label: "", threads: list }] : threadGroups(list, today, timezone, locale)).map(group => <div key={group.label}>
        {group.label && <p className="px-2.5 pb-1 text-xs text-muted-foreground">{group.label}</p>}{group.threads.map(thread => row(prefix, thread))}</div>)}
    </nav>
    {search?.threadsCursor && <button type="button" disabled={busy} onClick={() => void olderMatches()} className={`${quietAction} mt-2`}>More</button>}
    {!results && threadsCursor && <button type="button" disabled={busy} onClick={() => void olderThreads()} className={`${quietAction} mt-2`}>Older</button>}
  </>;
  const barButton = "grid size-11 shrink-0 cursor-pointer list-none place-items-center rounded-full hover:bg-muted lg:hidden [&::-webkit-details-marker]:hidden";
  const empty = !entry?.messages.length && !active;
  const unavailable = selectedId && !entry ? errors[selectedId] : undefined;
  const call = (className: string, words: string) => <button type="button" onClick={() => setCalling(true)} aria-label="Call" className={className}><Phone className="size-5 lg:size-4" aria-hidden="true" />{words}</button>;
  const dataAccess = <Link href="/settings#ai-access" title={reads ? `Reads ${reads}` : "Reads nothing yet"} aria-label={`AI data access: ${reads || "none"}`} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><ShieldCheck className="size-4" aria-hidden="true" /></Link>;

  return <main className="flex h-full flex-col lg:mx-auto lg:w-full lg:max-w-[1180px]">
    <ConversationSelection selectionKey={selectionKey} id={selectedId ?? "new"} />
    {calling && !callBlocked ? <VoiceCall key={activeId} conversationId={activeId} onAnswer={(question, answer) => onDone(activeId, question, answer, [], VOICE_CALL_TITLE)} onEnded={() => void callEnded(activeId)} onClose={() => setCalling(false)} /> : <>
    <div className="hidden px-10 pt-9 lg:block"><PageHeader path="/ai" actions={call(quietAction, "Call")} /></div>
    <div className="relative flex items-center border-b border-border px-1 pb-1 pt-[calc(var(--top-inset)+0.25rem)] lg:hidden">
      <button type="button" onClick={() => { if (window.history.length > 1) router.back(); else router.push("/"); }} aria-label="Back" className={barButton}><ChevronLeft className="size-6" aria-hidden="true" /></button>
      <h1 title={title} className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-tight">{title}</h1>
      <details ref={menu}><summary className={barButton} aria-label="Show conversations"><Menu className="size-5" aria-hidden="true" /></summary><div className="absolute inset-x-2 top-full z-20 mt-1 max-h-[75dvh] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-3 shadow-lg">{sidebar("mobile")}</div></details>
      <Link href={href("new")} onClick={event => open(event, null)} aria-label="New chat" className={barButton}><SquarePen className="size-5" aria-hidden="true" /></Link>
      {call(barButton, "")}
    </div>
    <div className="flex min-h-0 flex-1">
      <aside className="scroll-fade hidden h-full w-66 shrink-0 overflow-y-auto overscroll-contain pb-6 pl-7.5 pr-2 lg:block">{sidebar("desktop")}</aside>
      <section aria-label={title} className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain">
      <div className="mx-auto flex w-full max-w-[780px] flex-1 flex-col px-4 sm:px-8">
        {access?.ai === false && <div role="status" className="mt-2"><Empty action={<Link href="/settings#ai-access" className={outlineButton}>Set up</Link>}>Connect ChatGPT, Claude or an API key to start.</Empty></div>}
        {notice && <p role="alert" className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">{notice}<button type="button" onClick={() => setNotice("")} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground"><X className="size-4" aria-hidden="true" /></button></p>}
        {unavailable ? <div className="py-10"><Empty action={<Link href={href("new")} onClick={event => open(event, null)} className={outlineButton}>New chat</Link>}><span role="alert">{unavailable}</span></Empty></div>
          : selectedId && !entry ? <div className="space-y-6 py-6" role="status" aria-label="Loading conversation">{[0, 1].map(row => <div key={row} className="space-y-3"><div className="ml-auto h-9 w-1/2 animate-pulse rounded-3xl bg-muted" /><div className="h-4 w-5/6 animate-pulse rounded bg-muted" /><div className="h-4 w-2/3 animate-pulse rounded bg-muted" /></div>)}</div>
          : <>
            {entry?.cursor && <button type="button" disabled={busy} onClick={() => void olderMessages()} className={`${quietAction} mt-2 self-center`}>Older messages</button>}
            {!empty && <div className="py-6 lg:pt-1"><ChatMessages messages={entry?.messages ?? []} path={branch.path} onPick={branch.pick} editable models={access?.models} pending={active ?? (resuming ? RESUMED_RUN : undefined)} /></div>}
            <ChatForm key={activeId} conversationId={activeId} selectionKey={selectionKey} empty={empty} tools={dataAccess} parent={branch.end} model={entry?.conversation.model} persisted={!!entry} onStart={onStart} onEvent={onEvent} onDone={onDone} />
          </>}
        <div ref={end} />
      </div>
      </section>
    </div>
    {callBlocked && <VoiceKey onClose={() => setCalling(false)} />}
    </>}
  </main>;
}

const ATTACH_HINT = `Attach ${ATTACHMENT_HINT}: up to ${MAX_ATTACHMENTS} files of ${MAX_ATTACHMENT_LABEL} each`;
export function ChatComposer({ id, label, value, onChange, onSubmit, onStop, busy, disabled = false, placeholder, compact = false, busyText, attachments, voice, tools }: {
  id: string; label: string; value: string; onChange: (value: string) => void; onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onStop: () => void; busy: boolean; disabled?: boolean; placeholder: string; compact?: boolean; busyText: string; attachments?: ChatAttachments;
  voice?: { onSend: (text: string) => void }; tools?: React.ReactNode;
}) {
  const button = `flex items-center justify-center rounded-full bg-primary text-primary-foreground hover:opacity-90 ${compact ? "size-8" : "size-9"}`;
  const files = attachments?.items ?? [];
  const sendable = (value.trim() || attachments?.ready.length) && !attachments?.uploading && !files.some(item => item.error);
  return <form onSubmit={onSubmit} onPaste={event => { if (attachments && event.clipboardData.files.length) { event.preventDefault(); attachments.add(event.clipboardData.files); } }}
    className="relative rounded-2xl border border-input bg-card p-2 shadow-[0_8px_30px_-18px_rgb(0_0_0/0.35)] transition-colors focus-within:border-muted-foreground/50">
    {files.length > 0 && <ul className="flex flex-wrap gap-2 px-1 pb-2" aria-label="Attachments">{files.map(item => <li key={item.id} className={`flex max-w-56 items-center gap-2 rounded-lg border p-1.5 pr-1 text-xs ${item.error ? "border-danger text-danger" : "border-border"}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- private, signed or local blob images cannot go through the image optimizer */}
      {item.preview ? <img src={item.preview} alt="" className="size-8 shrink-0 rounded object-cover" /> : <FileText className="size-5 shrink-0" aria-hidden="true" />}
      <span role={item.error ? "alert" : undefined} className="min-w-0 truncate" title={item.error ?? item.name}>{item.error ?? item.name}</span>
      {!item.file && !item.error && <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-label="Uploading" />}
      <button type="button" onClick={() => attachments!.remove(item.id)} aria-label={`Remove ${item.name}`} className="rounded p-0.5 text-muted-foreground hover:text-foreground"><X className="size-3.5" aria-hidden="true" /></button>
    </li>)}</ul>}
    <label htmlFor={id} className="sr-only">{label}</label>
    <textarea id={id} value={value} onChange={event => onChange(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}
      maxLength={4000} rows={1} placeholder={placeholder} className={`block w-full resize-none bg-transparent [field-sizing:content] outline-none ${compact ? "max-h-48 min-h-10 px-2.5 py-2 text-sm" : "max-h-60 min-h-12 px-3 py-2.5 text-[15px]"}`} />
    <div className={`flex items-center justify-between gap-3 pl-1`}>
      <div className="flex min-w-0 items-center gap-0.5">
        {attachments && <label className={`flex shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground has-disabled:cursor-default has-disabled:opacity-40 ${"size-8"}`} title={ATTACH_HINT}>
          <span className="sr-only">{ATTACH_HINT}</span><Paperclip className="size-4" aria-hidden="true" />
          <input type="file" accept={ATTACHMENT_ACCEPT} multiple disabled={disabled || attachments.full} className="sr-only" onChange={event => { if (event.target.files) attachments.add(event.target.files); event.target.value = ""; }} />
        </label>}
        {tools}
        <span role={busy ? "status" : undefined} className="truncate text-xs text-muted-foreground">{busy ? files.length ? "Files send after this reply" : busyText : ""}</span>
      </div>
      <div className="flex items-center gap-1.5">{voice && <VoiceInput compact={compact} disabled={disabled} onSend={voice.onSend}
          onDone={text => { onChange(withSpoken(value, text)); document.getElementById(id)?.focus(); }} />}
        {busy && <button type="button" onClick={onStop} aria-label="Stop" className={button}><Square className={`${compact ? "size-3" : "size-3.5"} fill-current`} aria-hidden="true" /></button>}
        {(!busy || value.trim()) && <button disabled={disabled || !sendable || (busy && files.length > 0)} aria-label={busy ? "Queue message" : "Send"} className={`${button} disabled:opacity-30`}><ArrowUp className="size-4" aria-hidden="true" /></button>}</div></div>
  </form>;
}

const draftIsNotKeptWhenStorageIsBlocked = () => undefined;
const suggestions = [
  { icon: ScanSearch, prompt: "What changed in my spending last month?" },
  { icon: Telescope, prompt: "Can I afford a €600 trip next month?" },
  { icon: PencilLine, prompt: "Put my last payment in Groceries" },
  { icon: ChartNoAxesColumn, prompt: "Chart my spending by category this year" },
  { icon: Paintbrush, prompt: "Make Moneo warmer, with a serif font" },
  { icon: LayoutDashboard, prompt: "Put upcoming bills at the top of Today" },
];
export type ChatFormEvents = {
  onStart?: (conversationId: string, question: string, attachments: ChatAttachment[], spoken: boolean, after?: string | null) => void;
  onEvent?: (conversationId: string, event: ChatStreamEvent) => void;
  onDone?: (conversationId: string, question: string, result: (ChatAnswer & { requestId: string }) | null, attachments: ChatAttachment[]) => void;
};
function ModelSelect({ conversationId, agent, saved, persisted, value, onChange }: { conversationId: string; agent: "chat" | "artifacts"; saved: boolean; persisted: boolean; value: string; onChange: (model: string) => void }) {
  const [problem, setProblem] = useState("");
  async function choose(next: string) {
    onChange(next); setProblem("");
    if (!persisted) return;
    const response = await fetch(`/api/conversations/${conversationId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: next || null }) }).catch(() => null);
    if (!response?.ok) setProblem("Could not save the model for this chat. Try again.");
  }
  return <ModelPicker agent={agent} value={value} onChange={next => void choose(next)} problem={problem} title={saved ? "Model for this chat" : "Model for this chat; the default comes from Settings"} />;
}
export function ChatForm({ conversationId, selectionKey, empty = false, tools, placeholder = "Ask anything", autoSend, parent, model, persisted = false, agent = "chat", onStart, onEvent, onDone }: { conversationId: string; selectionKey: string; isNewConversation?: boolean; empty?: boolean; tools?: React.ReactNode; placeholder?: string; autoSend?: string; parent?: string | null; model?: string | null; persisted?: boolean; agent?: "chat" | "artifacts" } & ChatFormEvents) {
  const [message, setMessage] = useState("");
  const [chosen, setChosen] = useState(model ?? "");
  const draftKey = `moneo-chat-draft:${conversationId}`;
  const draftLoaded = useRef(false);
  useEffect(() => {
    try {
      if (draftLoaded.current) { if (message) sessionStorage.setItem(draftKey, message); else sessionStorage.removeItem(draftKey); return; }
      draftLoaded.current = true;
      const saved = sessionStorage.getItem(draftKey);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setMessage(current => current || saved);
    } catch { draftIsNotKeptWhenStorageIsBlocked(); }
  }, [message, draftKey]);
  const chat = useChatRequest();
  const files = useChatAttachments();
  const { send, cancel, busy, error, status } = chat;
  useAppEvent<{ prompt?: string; compact: boolean }>(DRAFT_EVENT, detail => { if (!detail.compact && detail.prompt) { setMessage(detail.prompt); document.getElementById("question")?.focus(); } });

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!message.trim() && !files.ready.length) return;
    if (busy) { if (files.items.length) return; enqueue(message); setMessage(""); return; }
    void sendMessage(message, false, files.ready);
  }

  function sendSpoken(text: string) {
    const typed = withSpoken(message, text);
    if (files.uploading || files.items.some(item => item.error) || (busy && files.items.length)) { setMessage(typed); document.getElementById("question")?.focus(); return; }
    if (busy) { enqueue(typed); setMessage(""); return; }
    void sendMessage(typed, false, files.ready, true);
  }

  async function sendMessage(typed: string, queued = false, attachments: ChatAttachment[] = [], spoken = false, branch?: Resend) {
    if (busy) return;
    const message = typed.trim() || ATTACHMENT_ONLY_MESSAGE;
    const requestModel = branch?.model ?? chosen;
    onStart?.(conversationId, message, attachments, spoken, branch?.after);
    if (!queued) { setMessage(""); files.clear(); }
    const result = await send({ conversationId, message, ...(branch?.regenerates && { regenerates: branch.regenerates }), ...(branch?.edits && { edits: branch.edits }),
      ...(!branch && !queued && parent && { parent }), ...(requestModel && { model: requestModel }),
      ...(spoken && { context: VOICE_CONTEXT }), ...(attachments.length && { attachments }) }, streamed => onEvent?.(conversationId, withSteers(streamed)));
    if (result) {
      selectConversation(selectionKey, conversationId);
    } else if (!queued) { setMessage(current => current || typed); files.restore(attachments); }
    onDone?.(conversationId, message, result, attachments);
  }

  function startQueued(next: string) {
    if (busy) return false;
    void sendMessage(next, true);
    return true;
  }
  const { queue, enqueue, remove, steer, withSteers, canSteer } = useChatQueue(chat, conversationId, startQueued);

  const autoSent = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!autoSend) { autoSent.current = undefined; return; }
    if (autoSent.current === autoSend) return;
    autoSent.current = autoSend;
    void sendMessage(autoSend);
  });
  useAppEvent<Resend>(RESEND_EVENT, detail => { void sendMessage(detail.message, true, detail.attachments, detail.spoken, detail); });

  const composer = <><ChatQueue items={queue} canSteer={canSteer} onSteer={item => void steer(item)} onRemove={remove} /><ChatComposer id="question" label="Ask about your finances" value={message} onChange={setMessage} onSubmit={submit} onStop={() => void cancel()} busy={busy} placeholder={placeholder} busyText="" attachments={files} voice={{ onSend: sendSpoken }}
    tools={<>{tools}<ModelSelect conversationId={conversationId} agent={agent} saved={!!model} persisted={persisted} value={chosen} onChange={setChosen} /></>} /></>;
  const notices = <>{error && <p role="alert" className="mt-2 px-3 text-sm text-danger">{error}</p>}
    {status === "canceled" && <p role="status" className="mt-2 px-3 text-sm text-muted-foreground">Stopped</p>}</>;

  if (empty) return <div className="flex flex-1 flex-col justify-center pb-[12vh] max-lg:pb-0 max-lg:pt-6">
    <h2 className="text-balance px-1 text-3xl font-semibold tracking-[-0.035em] max-lg:mt-auto max-lg:text-2xl">Ask about your money</h2>
    <div className="sticky bottom-0 z-10 mt-5 bg-background max-lg:order-last max-lg:mt-6 max-lg:pb-[calc(0.5rem+env(safe-area-inset-bottom))] max-lg:pt-2">{composer}{notices}</div>
    <ul className="mt-4 grid gap-x-3 max-lg:mb-auto sm:grid-cols-2">{suggestions.map(({ icon: Icon, prompt }) => <li key={prompt}><button type="button" onClick={() => { setMessage(prompt); document.getElementById("question")?.focus(); }} className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:min-h-9"><Icon className="size-4 shrink-0" aria-hidden="true" />{prompt}</button></li>)}</ul>
  </div>;

  return <div className="sticky bottom-0 mt-auto bg-gradient-to-t from-background from-70% to-transparent pb-5 pt-6 max-lg:pb-[calc(0.5rem+env(safe-area-inset-bottom))]">{composer}{notices}</div>;
}

export const DRAFT_EVENT = "moneo-chat-draft";
function FollowUps({ items, compact }: { items: FollowUp[]; compact: boolean }) {
  if (!items.length) return null;
  const chip = `rounded-full border border-input text-muted-foreground hover:bg-muted hover:text-foreground ${compact ? "px-3 py-1 text-xs" : "px-3.5 py-2 text-[13px]"}`;
  return <div className="mt-3 flex flex-wrap gap-2" aria-label="Suggested next steps">{items.map(item => item.href
    ? <Link key={item.label} href={item.href} className={chip}>{item.label} →</Link>
    : <button key={item.label} type="button" className={chip} onClick={() => window.dispatchEvent(new CustomEvent(DRAFT_EVENT, { detail: { prompt: item.prompt, compact } }))}>{item.label}</button>)}</div>;
}
function Plan({ steps, done, collapsed = false }: { steps: string[]; done: boolean; collapsed?: boolean }) {
  return <details open={!collapsed || undefined} className="group my-2 text-sm">
    <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">{done ? <ListChecks className="size-3.5" aria-hidden="true" /> : <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}Plan<ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" /></summary>
    <ol className="mt-1 list-decimal space-y-0.5 pl-5">{steps.map(step => <li key={step}>{step}</li>)}</ol>
  </details>;
}
function MessageFiles({ files }: { files?: ChatAttachment[] }) {
  if (!files?.length) return null;
  return <ul className="mb-2 ml-auto flex w-fit max-w-[85%] flex-wrap justify-end gap-2" aria-label="Attachments">{files.map(file => {
    const href = `/api/chat/attachments?${new URLSearchParams({ path: file.path })}`;
    return <li key={file.path}><a href={href} target="_blank" rel="noreferrer" title={file.name} className="block">
      {/* eslint-disable-next-line @next/next/no-img-element -- private, signed or local blob images cannot go through the image optimizer */}
      {file.type.startsWith("image/") ? <img src={href} alt={file.name} className="h-28 max-w-48 rounded-xl border border-border object-cover" />
        : <span className="flex max-w-56 items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm"><FileText className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{file.name}</span></span>}
    </a></li>;
  })}</ul>;
}
const AiMessage = dynamic(() => import("./ai-message").then(module => module.AiMessage), {
  loading: () => <div className="h-5 w-2/3 animate-pulse rounded bg-muted" aria-hidden="true" />,
});
export type ChatItem = Omit<HistoryMessage, "tools"> & { tools?: (string | ToolStep)[]; plan?: string[]; followUps?: FollowUp[] };
export const RESUMED_RUN: PendingExchange = { question: "", tools: [] };
export type PendingExchange = { question: string; spoken?: boolean; attachments?: ChatAttachment[]; tools: ToolStep[]; answer?: string; streaming?: boolean; plan?: string[]; steers?: string[]; after?: string | null };
export function localExchange(question: string, result: ChatAnswer & { requestId: string }, finished: PendingExchange | undefined, attachments: ChatAttachment[]): { messages: ChatItem[]; node: ChatNode } {
  const now = new Date().toISOString();
  const request = result.requestId;
  return {
    node: { id: request, parent: result.parent ?? null, regenerates: result.regenerates ?? null, created_at: now },
    messages: [
      ...(result.regenerates ? [] : [{ id: `local-${crypto.randomUUID()}`, role: "user" as const, content: question.trim(), created_at: now, attachments, spoken: finished?.spoken, request }]),
      ...(finished?.steers ?? []).map(content => ({ id: `local-${crypto.randomUUID()}`, role: "user" as const, content, created_at: now, request, steer: true })),
      { id: `local-${crypto.randomUUID()}`, role: "assistant", content: result.answer, created_at: now, request, answer_of: result.regenerates ?? request, tools: finished?.tools.length ? finished.tools : result.toolsUsed, plan: finished?.plan, followUps: result.followUps, model: result.model },
    ],
  };
}
function QuestionEditor({ initial, onSave, onCancel }: { initial: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  return <form className="ml-auto w-full max-w-[85%] space-y-2" onSubmit={event => { event.preventDefault(); if (text.trim()) onSave(text.trim()); }}>
    <label className="sr-only" htmlFor="edit-question">Edit your message</label>
    <textarea id="edit-question" autoFocus value={text} maxLength={4000} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === "Escape") onCancel(); }}
      className="block max-h-60 min-h-20 w-full resize-none rounded-2xl border border-border bg-input px-4 py-3 text-[15px] [field-sizing:content] focus:border-foreground focus:outline-none" />
    <span className="flex justify-end gap-2">
      <button type="button" onClick={onCancel} className="min-h-10 rounded-lg px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">Cancel</button>
      <button disabled={!text.trim()} className="min-h-10 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40">Send</button>
    </span>
  </form>;
}
function Spoken({ show }: { show?: boolean }) {
  return show ? <><Mic className="mr-1.5 inline size-3.5 align-[-2px] text-muted-foreground" aria-hidden="true" /><span className="sr-only">Spoken: </span></> : null;
}
export function ChatMessages({ messages, path = [], onPick, editable = false, models, pending, compact = false, toolResult }: { messages: ChatItem[]; path?: PathStep[]; onPick?: (key: string, id: string) => void; editable?: boolean; models?: string[]; pending?: PendingExchange | null; compact?: boolean; toolResult?: (step: ToolStep, key: number, regenerate: Resend | null) => React.ReactNode }) {
  const bubble = `ml-auto w-fit max-w-[85%] whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[18px_18px_4px_18px] bg-muted ${compact ? "px-3.5 py-2 text-sm" : "px-4 py-2.5 text-[15px]"}`;
  const files = useMemo(() => [...messages.flatMap(item => item.attachments ?? []), ...(pending?.attachments ?? [])], [messages, pending?.attachments]);
  const [editing, setEditing] = useState<string | null>(null);
  const results = (tools: (string | ToolStep)[], regenerate: Resend | null = null) => toolResult && tools.map((step, index) => typeof step === "string" ? null : toolResult(step, index, regenerate));
  const assistant = (body: React.ReactNode) => <div className="min-w-0"><p className="sr-only">Moneo</p>{body}</div>;
  const time = (at: string) => <time className="sr-only" dateTime={at} suppressHydrationWarning>{new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>;
  const answer = (item: ChatItem, actions: { regenerate?: Resend | null; versions?: Versions; last?: boolean } = {}) => assistant(<>{item.plan && <Plan steps={item.plan} done collapsed />}<AiToolActivity tools={item.tools ?? []} />{results(item.tools ?? [], actions.regenerate ?? null)}<AiMessage content={item.content} files={files} />
    <MessageActions content={item.content} model={item.model} regenerate={actions.regenerate ?? null} models={models} versions={actions.versions} />{actions.last && !pending && <FollowUps items={item.followUps ?? []} compact={compact} />}</>);
  const userBubble = (item: ChatItem) => <><MessageFiles files={item.attachments} /><p className={bubble}><Spoken show={item.spoken} />{item.content}</p></>;
  const shownUntil = pending?.after === undefined ? path.length : pending.after === null ? 0 : path.findIndex(step => step.answer === pending.after) + 1 || path.length;
  const shown = path.slice(0, shownUntil);
  const onPath = new Set(shown.flatMap(step => [step.question, step.answer]));
  const calls = messages.filter(item => item.call && item.requests?.some(id => onPath.has(id)));
  const canChange = editable && !pending;
  const blocks: { key: string; at: string; body: React.ReactNode }[] = [
    ...messages.filter(item => item.call ? !item.requests?.length : !item.request).map(item => ({ key: item.id, at: item.created_at,
      body: <>{time(item.created_at)}{item.call ? <VoiceCallCard call={item.call} createdAt={item.created_at} /> : item.role === "user" ? userBubble(item) : answer(item, { last: item === messages.at(-1) })}</> })),
    ...calls.map(item => ({ key: item.id, at: item.created_at, body: item.call && <VoiceCallCard call={item.call} createdAt={item.created_at} /> })),
    ...shown.flatMap((step, position) => {
      if (calls.some(call => call.requests?.includes(step.answer))) return [];
      const question = messages.find(item => item.role === "user" && !item.steer && !item.call && item.request === step.question);
      const reply = messages.find(item => item.role === "assistant" && !item.call && item.request === step.answer);
      if (!question && !reply) return [];
      const steers = messages.filter(item => item.steer && item.request === step.answer);
      const questionVersions = step.questions.length > 1 ? { index: step.questions.indexOf(step.question), count: step.questions.length, onChange: (next: number) => onPick?.(questionPick(step), step.questions[next]) } : undefined;
      const answerVersions = { index: step.answers.indexOf(step.answer), count: step.answers.length, onChange: (next: number) => onPick?.(answerPick(step), step.answers[next]) };
      return [{ key: step.answer, at: question?.created_at ?? reply?.created_at ?? "", body: <div className="space-y-5">
        {question && (editing === step.question ? <QuestionEditor initial={question.content} onCancel={() => setEditing(null)} onSave={text => { setEditing(null); resend(editOf(step, question, text)); }} />
          : <div className="group">{time(question.created_at)}<MessageFiles files={question.attachments} />
            <div className="flex items-center justify-end gap-1 text-muted-foreground">
              {canChange && <button type="button" aria-label="Edit message" title="Edit" onClick={() => setEditing(step.question)} className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-muted hover:text-foreground lg:size-8 lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100"><Pencil className="size-3.5" aria-hidden="true" /></button>}
              <p className={`${bubble} ml-0! text-foreground`}><Spoken show={question.spoken} />{question.content}</p></div>
            {questionVersions && <div className="mt-1 flex justify-end text-muted-foreground"><VersionPicker label="question" versions={questionVersions} /></div>}
          </div>)}
        {steers.map(steer => <p key={steer.id} className={bubble}>{steer.content}</p>)}
        {reply && answer(reply, { regenerate: canChange && question ? regenerateOf(step, question) : null, last: position === shown.length - 1, versions: answerVersions })}
      </div> }];
    }),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return <div className={`min-w-0 max-w-full ${compact ? "space-y-6" : "space-y-8"}`} aria-live="polite">
    {blocks.map(block => <article key={block.key}>{block.body}</article>)}
    {pending && <article className={compact ? "space-y-6" : "space-y-8"}>
      {pending.question && <div><MessageFiles files={pending.attachments} /><p className={bubble}><Spoken show={pending.spoken} />{pending.question}</p></div>}
      {pending.steers?.map((steer, index) => <p key={index} className={bubble}>{steer}</p>)}
      {assistant(<>{pending.plan && <Plan steps={pending.plan} done={Boolean(pending.answer)} />}<AiToolActivity tools={pending.tools} />{results(pending.tools)}{pending.answer ? <AiMessage content={pending.answer} streaming={pending.streaming} files={files} />
        : <p role="status" className="flex items-center gap-2 py-1 text-sm text-muted-foreground"><span className="flex gap-1" aria-hidden="true">{[0, 150, 300].map(delay => <span key={delay} className="size-1.5 rounded-full bg-muted-foreground motion-safe:animate-bounce" style={{ animationDelay: `${delay}ms` }} />)}</span>{!pending.tools.length ? "Thinking…" : pending.tools.some(tool => tool.state === "running") ? "Looking…" : "Writing…"}</p>}</>)}
    </article>}
  </div>;
}
export function applyChatEvent(pending: PendingExchange, event: { type: string; id?: string; name?: string; state?: ToolStep["state"]; input?: unknown; output?: string; answer?: string; text?: string; steps?: string[]; steers?: { id: string; content: string }[] }): PendingExchange {
  if (event.type === "delta" && event.text) return { ...pending, answer: (pending.answer ?? "") + event.text, streaming: true };
  if (event.type === "tool" && event.name && event.state) {
    const step: ToolStep = { id: event.id, name: event.name, state: event.state, ...(event.input !== undefined && { input: event.input }), ...(event.output !== undefined && { output: event.output }) };
    const index = pending.tools.findIndex(tool => event.id ? tool.id === event.id : tool.name === event.name && tool.state === "running");
    return { ...pending, tools: index < 0 ? [...pending.tools, step] : pending.tools.map((tool, i) => i === index ? { ...tool, ...step } : tool) };
  }
  if (event.type === "steered" && event.steers?.length) return { ...pending, steers: [...pending.steers ?? [], ...event.steers.map(steer => steer.content)] };
  if (event.type === "plan" && event.steps) return { ...pending, plan: event.steps };
  if (event.type === "answer" && event.answer) return { ...pending, answer: event.answer, streaming: false };
  return pending;
}

export function ChatQueue({ items, canSteer, onSteer, onRemove }: { items: QueuedMessage[]; canSteer: boolean; onSteer: (item: QueuedMessage) => void; onRemove: (id: string) => void }) {
  if (!items.length) return null;
  return <ul aria-label="Queued messages" className="mb-2 space-y-1">
    {items.map(item => <li key={item.id} className="flex items-center gap-2 rounded-2xl border border-border bg-card px-3 py-1.5 text-sm">
      <span className="min-w-0 flex-1 truncate" title={item.message}>{item.message}</span>
      <button type="button" disabled={!canSteer || item.steering} onClick={() => onSteer(item)} className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40">
        <CornerDownRight className="size-3" aria-hidden="true" />{item.steering ? "Steering…" : "Steer"}</button>
      <button type="button" onClick={() => onRemove(item.id)} aria-label="Remove queued message" className="shrink-0 rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-3.5" aria-hidden="true" /></button>
    </li>)}
  </ul>;
}

const toolLabels: Record<string, string> = {
  transactions_search: "Search transactions", analytics_cashflow: "Calculate cashflow",
  accounts_list: "List accounts", accounts_getBalances: "Read dated balances",
  goals_list: "Read goals", forecast_evaluate: "Evaluate forecast", imports_status: "Read import status",
  transactions_setCategory: "Apply selected category change",
  shared_expenses: "Read shared expenses", shared_split: "Split with people", shared_split_confirm: "Confirm shared split",
  finance_investigate: "Investigate transactions", finance_entities: "Resolve accounts, categories and merchants",
  finance_detail: "Read transaction detail", finance_scenario: "Compare a what-if scenario", plan_investigation: "Plan the investigation",
  investments_portfolio: "Read Scalable portfolio", investments_transactions: "Read Scalable trades", investments_security: "Look up a security",
  investments_readTools: "Explore Scalable data", investments_read: "Read Scalable details", investments_calculate: "Calculate from records",
  investments_watchlist: "Read Scalable watchlist", investments_order: "Preview a Scalable order", investments_cancelOrder: "Prepare an order cancellation",
  document_read: "Read an attached file", write_page: "Design the page", card_preset: "Make a Today card", write_card: "Design a Today card", remove_card: "Remove a Today card",
  customize_read: "Look at the app", customize_change: "Change the app",
};
export type ToolStep = { id?: string; name: string; state: "running" | "done" | "failed"; input?: unknown; output?: string };
function toolSummary(input: unknown): string {
  const values: string[] = [];
  const walk = (value: unknown) => {
    if (values.length >= 4 || value === null || value === undefined) return;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") { const text = String(value); if (text && text.length <= 40) values.push(text); }
    else if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(input);
  return values.join(" · ");
}
const toolBlock = "mt-1 max-h-60 max-w-full overflow-auto whitespace-pre rounded-md bg-muted p-2 font-mono text-[11px] text-foreground";
function ToolActivityStep({ step }: { step: ToolStep }) {
  const icon = step.state === "running" ? <LoaderCircle className="size-3.5 animate-spin" aria-label="Running" /> : step.state === "failed" ? <X className="size-3.5 text-danger" aria-label="Failed" /> : <Check className="size-3.5" aria-label="Done" />;
  const summary = toolSummary(step.input);
  const line = <span className="flex min-w-0 items-center gap-1.5 [&>svg]:shrink-0">{icon}<span className="truncate">{toolLabels[step.name] ?? step.name}{summary && <span className="opacity-75"> · {summary}</span>}</span></span>;
  if (step.input === undefined && step.output === undefined) return <li className="min-w-0">{line}</li>;
  return <li className="min-w-0"><details className="group/step min-w-0">
    <summary className="flex min-w-0 cursor-pointer list-none items-center gap-1 hover:text-foreground [&::-webkit-details-marker]:hidden">
      <span className="min-w-0 flex-1">{line}</span><ChevronRight className="size-3.5 shrink-0 transition-transform group-open/step:rotate-90" aria-hidden="true" />
    </summary>
    {step.input !== undefined && <><p className="mt-1 text-xs font-medium">Input</p><pre className={toolBlock}>{JSON.stringify(step.input, null, 2)}</pre></>}
    {step.output !== undefined && <><p className="mt-1 text-xs font-medium">Output</p><pre className={toolBlock}>{step.output}</pre></>}
  </details></li>;
}
function AiToolActivity({ tools }: { tools: (string | ToolStep)[] }) {
  if (!tools.length) return null;
  const steps = tools.map(tool => typeof tool === "string" ? { name: tool, state: "done" as const } : tool);
  const running = steps.some(step => step.state === "running");
  const count = `${steps.length} ${steps.length === 1 ? "tool" : "tools"}`;
  return <details open={running || undefined} className="group my-2 min-w-0 text-sm text-muted-foreground">
    <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md py-1 hover:text-foreground [&::-webkit-details-marker]:hidden">
      {running && <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}{running ? `Using ${count}…` : `Used ${count}`}
      <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />
    </summary>
    <ul className="mt-1 min-w-0 space-y-1 border-l-2 border-border pl-3">{steps.map((step, index) => <ToolActivityStep key={step.id ?? `${step.name}-${index}`} step={step} />)}</ul>
  </details>;
}

const RESEND_EVENT = "moneo-chat-resend";
export type Resend = { message: string; attachments: ChatAttachment[]; spoken: boolean; after: string | null; regenerates?: string; edits?: string; model?: string };
type Versions = { index: number; count: number; onChange: (index: number) => void };
export const regenerateOf = (step: PathStep, question: ChatItem): Resend =>
  ({ message: question.content, attachments: question.attachments ?? [], spoken: !!question.spoken, after: step.after, regenerates: step.question });
export const editOf = (step: PathStep, question: ChatItem, message: string): Resend =>
  ({ message, attachments: question.attachments ?? [], spoken: false, after: step.after, edits: step.question });
const resend = (detail: Resend) => window.dispatchEvent(new CustomEvent(RESEND_EVENT, { detail }));
const actionBtn = "flex size-11 items-center justify-center rounded-lg hover:bg-muted hover:text-foreground lg:size-8";
function VersionPicker({ versions, label }: { versions?: Versions; label: string }) {
  if (!versions || versions.count < 2) return null;
  const { index, count, onChange } = versions;
  return <span className="flex items-center">
    <button type="button" aria-label={`Previous ${label}`} disabled={index === 0} className={`${actionBtn} disabled:opacity-40`} onClick={() => onChange(index - 1)}><ChevronLeft className="size-4" aria-hidden="true" /></button>
    <span className="text-xs tabular-nums" aria-label={`${label[0]?.toUpperCase()}${label.slice(1)} ${index + 1} of ${count}`}>{index + 1}/{count}</span>
    <button type="button" aria-label={`Next ${label}`} disabled={index === count - 1} className={`${actionBtn} disabled:opacity-40`} onClick={() => onChange(index + 1)}><ChevronRight className="size-4" aria-hidden="true" /></button>
  </span>;
}
export function RegenerateButtons({ regenerate, models, label, className = actionBtn }: { regenerate: Resend; models: string[]; label: string; className?: string }) {
  return <>
    <button type="button" aria-label={label} title={label} className={className} onClick={() => resend(regenerate)}><RotateCcw className="size-3.5" aria-hidden="true" /></button>
    {models.length > 0 && <details className="relative">
      <summary aria-label={`${label} with another model`} title={`${label} with another model`} className={`${className} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}><ChevronDown className="size-3.5" aria-hidden="true" /></summary>
      <div className="absolute bottom-full right-0 z-20 mb-1 w-56 rounded-xl border border-border bg-card p-1 shadow-lg sm:left-0 sm:right-auto">
        <p className="px-2.5 py-1.5 text-xs text-muted-foreground">{label} with</p>
        {models.map(option => <button key={option} type="button" className="block w-full truncate rounded-lg px-2.5 py-2 text-left text-sm text-foreground hover:bg-muted"
          onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); resend({ ...regenerate, model: option }); }}>{option}</button>)}
      </div>
    </details>}
  </>;
}
function MessageActions({ content, model, regenerate, models = [], versions }: { content: string; model?: string; regenerate: Resend | null; models?: string[]; versions?: Versions }) {
  const [copied, setCopied] = useState(false);
  return <div className="group/actions -ml-2 mt-1.5 flex items-center text-muted-foreground">
    <VersionPicker versions={versions} label="answer" />
    <button type="button" aria-label="Copy message" title="Copy" className={actionBtn} onClick={async () => {
      try { await navigator.clipboard.writeText(content); setCopied(true); } catch { setCopied(false); }
    }}>{copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}</button>
    {regenerate && <RegenerateButtons regenerate={regenerate} models={models} label="Regenerate" />}
    {model && <span className="ml-1.5 min-w-0 truncate text-xs transition-opacity lg:opacity-0 lg:group-focus-within/actions:opacity-100 lg:group-hover/actions:opacity-100"><span className="sr-only">Model: </span>{model}</span>}
  </div>;
}

function callDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min${seconds % 60 ? ` ${seconds % 60} s` : ""}` : `${seconds} s`;
}
const CALL_STATUS = { running: "still running", completed: "finished afterwards", failed: "failed", canceled: "stopped" } as const;
const callFold = "group text-sm";
const callFoldTitle = "flex min-h-10 cursor-pointer list-none items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden";
function VoiceCallCard({ call, createdAt }: { call: CallCard; createdAt: string }) {
  const bullets = call.summary?.split("\n").map(line => line.replace(/^-\s*/, "")).filter(Boolean) ?? [];
  return <section aria-label="Voice call" className="space-y-3 rounded-2xl border border-border p-4">
    <div className="flex items-center gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground text-background"><Phone className="size-4" aria-hidden="true" /></span>
      <p className="text-sm leading-tight"><span className="block font-medium">Voice call</span><span className="text-xs text-muted-foreground">{callDuration(call.durationSeconds)} · <time dateTime={createdAt} suppressHydrationWarning>{new Date(createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></span></p></div>
    {call.summaryStatus === "pending" && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />Writing the summary…</p>}
    {bullets.length > 0 && <ul aria-label="Call summary" className="list-disc space-y-1 pl-5 text-[15px]">{bullets.map(line => <li key={line}>{line}</li>)}</ul>}
    {call.cards.length > 0 && <div role="region" aria-label="Cards from this call">{call.cards.map(id => <IouCard key={id} id={id} />)}</div>}
    {call.unfinished.length > 0 && <div><p className="pb-1 text-[13px] text-muted-foreground">Unfinished</p>
      <ul className="space-y-1 text-sm">{call.unfinished.map((task, index) => <li key={index} className="flex items-center gap-2">
        {task.status === "running" ? <LoaderCircle className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" aria-hidden="true" /> : <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${task.status === "completed" ? "bg-success" : task.status === "failed" ? "bg-danger" : "bg-subtle"}`} />}
        <span className="min-w-0">{task.text} <span className="text-muted-foreground">· {CALL_STATUS[task.status]}</span></span></li>)}</ul></div>}
    {call.exchanges.length > 0 && <details className={callFold}><summary className={callFoldTitle}>{call.exchanges.filter(item => item.role === "user").length} requests<ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" /></summary>
      <div className="space-y-4 pb-3">{call.exchanges.map(item => item.role === "user"
        ? <p key={item.id} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl bg-input px-3.5 py-2">{item.content}</p>
        : <AiMessage key={item.id} content={item.content} />)}</div></details>}
    {call.transcript.length > 0 && <details className={callFold}><summary className={callFoldTitle}>Full transcript<ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" /></summary>
      <ol aria-label="Transcript" className="space-y-2 pb-3">{call.transcript.map((turn, index) => <li key={index}><span className="font-medium">{turn.role === "user" ? "You" : "Moneo"}: </span>{turn.text}</li>)}</ol></details>}
  </section>;
}
