"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { VoiceKey } from "@/components/voice-key";
import { useFollowOutput } from "@/lib/use-follow-output";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronLeft, Menu, MoreHorizontal, Pencil, Phone, RefreshCw, ScanSearch, Search, ShieldCheck, SquarePen, Trash2, X } from "lucide-react";
import { Drawer } from "@/components/ui/drawer";
import { iconButton } from "@/components/ui/inspector";
import { Empty, PageHeader, quietAction } from "@/components/ui/page";
import { outlineButton } from "@/components/form-styles";
import { threadGroups } from "@/lib/ai/thread-groups";
import { DetailsMenu, useDismissDetails } from "@/components/details-menu";
import { ChatForm } from "@/components/chat-form";
import { ChatMessages, RESUMED_RUN, applyChatEvent, localExchange, type ChatItem, type PendingExchange } from "./chat-messages";
import { useChatPath } from "@/lib/ai/use-chat-path";
import type { ChatNode } from "@/lib/ai/chat-tree";
import { usePolling } from "@/lib/use-polling";
import { useDelay } from "@/lib/use-timeout";
import { ConversationSelection } from "@/lib/ai/selected-conversation";
import { useAiAccess } from "@/lib/ai/use-ai-access";
import { VOICE_CALL_TITLE } from "@/lib/ai/voice-access";
import type { HistoryThread } from "@/lib/ai/conversation-history";
import type { ChatAnswer, ChatStreamEvent } from "@/lib/ai/use-chat-request";
import type { ChatAttachment } from "@/lib/ai/chat-attachments";

const AnalysisPanel = dynamic(() => import("@/components/analysis-panel").then(module => module.AnalysisPanel), {
  ssr: false, loading: () => <p role="status" className="text-sm text-muted-foreground">Loading…</p>,
});
const VoiceCall = dynamic(() => import("./voice-call").then(module => module.VoiceCall), { ssr: false });

type Entry = { conversation: HistoryThread; messages: ChatItem[]; requests: ChatNode[]; cursor: string | null; running?: string | null };
type Loaded = { selected: HistoryThread; messages: ChatItem[]; requests?: ChatNode[]; messagesCursor: string | null; running?: string | null };
type SearchPage = { threads: HistoryThread[]; threadsCursor: string | null; total: number };
type ChatWorkspaceInitial = { threads: HistoryThread[]; threadsCursor: string | null; selected: HistoryThread | null; messages: ChatItem[]; requests: ChatNode[]; messagesCursor: string | null; running?: string | null };
const NO_REQUESTS: ChatNode[] = [];
const NO_MESSAGES: ChatItem[] = [];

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
  const groups = useMemo(() => results ? [{ label: "", threads: list }] : threadGroups(list, today, timezone, locale), [results, list, today, timezone, locale]);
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
      {groups.map(group => <div key={group.label}>
        {group.label && <p className="px-2.5 pb-1 text-xs text-muted-foreground">{group.label}</p>}{group.threads.map(thread => row(prefix, thread))}</div>)}
    </nav>
    {search?.threadsCursor && <button type="button" disabled={busy} onClick={() => void olderMatches()} className={`${quietAction} mt-2`}>More</button>}
    {!results && threadsCursor && <button type="button" disabled={busy} onClick={() => void olderThreads()} className={`${quietAction} mt-2`}>Older</button>}
  </>;
  const barButton = "grid size-11 shrink-0 cursor-pointer list-none place-items-center rounded-full hover:bg-muted lg:hidden [&::-webkit-details-marker]:hidden";
  const empty = !entry?.messages.length && !active;
  const unavailable = selectedId && !entry ? errors[selectedId] : undefined;
  const call = (className: string, words: string) => <button type="button" onClick={() => setCalling(true)} aria-label="Call" className={className}><Phone className="size-5 lg:size-4" aria-hidden="true" />{words}</button>;
  const review = (className: string, words: string) => <Drawer wide title="Deep review" hash="review" triggerLabel="Deep review" triggerClassName={className} trigger={<><ScanSearch className="size-5 lg:size-4" aria-hidden="true" />{words}</>}><AnalysisPanel locale={locale} timezone={timezone} /></Drawer>;
  const dataAccess = <Link href="/settings#ai-access" title={reads ? `Reads ${reads}` : "Reads nothing yet"} aria-label={`AI data access: ${reads || "none"}`} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><ShieldCheck className="size-4" aria-hidden="true" /></Link>;

  return <main className="flex h-full flex-col lg:mx-auto lg:w-full lg:max-w-[1180px]">
    <ConversationSelection selectionKey={selectionKey} id={selectedId ?? "new"} />
    {calling && !callBlocked ? <VoiceCall key={activeId} conversationId={activeId} onAnswer={(question, answer) => onDone(activeId, question, answer, [], VOICE_CALL_TITLE)} onEnded={() => void callEnded(activeId)} onClose={() => setCalling(false)} /> : <>
    <div className="hidden px-10 pt-9 lg:block"><PageHeader path="/ai" actions={<>{review(quietAction, "Deep review")}{call(quietAction, "Call")}</>} /></div>
    <div className="relative flex items-center border-b border-border px-1 pb-1 pt-[calc(var(--top-inset)+0.25rem)] lg:hidden">
      <button type="button" onClick={() => { if (window.history.length > 1) router.back(); else router.push("/"); }} aria-label="Back" className={barButton}><ChevronLeft className="size-6" aria-hidden="true" /></button>
      <h1 title={title} className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-tight">{title}</h1>
      <details ref={menu}><summary className={barButton} aria-label="Show conversations"><Menu className="size-5" aria-hidden="true" /></summary><div className="absolute inset-x-2 top-full z-20 mt-1 max-h-[75dvh] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-3 shadow-lg">{sidebar("mobile")}</div></details>
      <Link href={href("new")} onClick={event => open(event, null)} aria-label="New chat" className={barButton}><SquarePen className="size-5" aria-hidden="true" /></Link>
      {review(barButton, "")}{call(barButton, "")}
    </div>
    <div className="flex min-h-0 flex-1">
      <aside className="scroll-fade hidden h-full w-66 shrink-0 overflow-y-auto overscroll-contain pb-6 pl-7.5 pr-2 lg:block">{sidebar("desktop")}</aside>
      <section aria-label={title} className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain">
      <div className="mx-auto flex w-full max-w-[780px] flex-1 flex-col px-4 sm:px-8">
        {access?.ai === false && <div role="status" className="mt-2"><Empty action={<Link href="/settings#ai-access" className={outlineButton}>Set up</Link>}>Connect ChatGPT, Claude, Antigravity or an API key to start.</Empty></div>}
        {notice && <p role="alert" className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">{notice}<button type="button" onClick={() => setNotice("")} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground"><X className="size-4" aria-hidden="true" /></button></p>}
        {unavailable ? <div className="py-10"><Empty action={<Link href={href("new")} onClick={event => open(event, null)} className={outlineButton}>New chat</Link>}><span role="alert">{unavailable}</span></Empty></div>
          : selectedId && !entry ? <div className="space-y-6 py-6" role="status" aria-label="Loading conversation">{[0, 1].map(row => <div key={row} className="space-y-3"><div className="ml-auto h-9 w-1/2 animate-pulse rounded-3xl bg-muted" /><div className="h-4 w-5/6 animate-pulse rounded bg-muted" /><div className="h-4 w-2/3 animate-pulse rounded bg-muted" /></div>)}</div>
          : <>
            {entry?.cursor && <button type="button" disabled={busy} onClick={() => void olderMessages()} className={`${quietAction} mt-2 self-center`}>Older messages</button>}
            {!empty && <div className="py-6 lg:pt-1"><ChatMessages messages={entry?.messages ?? NO_MESSAGES} path={branch.path} onPick={branch.pick} editable models={access?.models} pending={active ?? (resuming ? RESUMED_RUN : undefined)} /></div>}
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
