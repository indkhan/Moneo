import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requireWorkspace } from "@/lib/auth";
import { AutoRefresh } from "@/components/auto-refresh";
import { SkeletonTable } from "@/components/skeleton";
import { usageLabel, type ReportedUsage } from "@/lib/ai/usage";
import { answerCardIds, STANDALONE_KINDS } from "@/lib/ai/open-proposals";
import { DismissAttention } from "./dismiss-button";
import { UndoAgentChange } from "./undo-agent-change";
import { listSharedExpensePeople, listLoanRepayments, listPersonLines, listSharedPaybackAllocations, listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import type { ReadonlyDb } from "@/lib/database";
import { PaybackReview } from "../../money/shared-expenses/payback-review";
import { dedupePaybackReviews } from "../../money/shared-expenses/share-view";

export const metadata = { title: "Activity log" };

const FILTERS = { all: "All", attention: "Needs attention", imports: "Imports", analyses: "Reviews", chats: "Chats", agents: "Agents" } as const;
type Filter = keyof typeof FILTERS;
type Kind = "imports" | "analyses" | "chats" | "agents";
type DismissTarget = { kind: "import" | "analysis" | "chat"; id: string };
type Item = { key: string; kind: Kind; at: string; badge: string; title: string; detail: string; href: string; attention: boolean; quiet?: boolean; state: string; action?: string; dismiss?: DismissTarget; undo?: string };

const JOB_STATE: Record<string, string> = { queued: "In progress", running: "In progress", completed: "Completed", failed: "Failed", canceled: "Stopped" };
const AGENT_STATE: Record<string, string> = { running: "In progress", done: "Completed", failed: "Failed", suggested: "Suggested", undone: "Undone" };
const EMPTY: Record<Exclude<Filter, "all" | "attention">, string> = { imports: "No imports yet.", analyses: "No deep reviews yet.", chats: "No chat activity yet.", agents: "No agent changes yet." };
const truncate = (value: string | null | undefined, max = 160) => !value ? "" : value.length > max ? `${value.slice(0, max)}…` : value;
const CHUNK = 100;

async function loadPaybackActivity(db: ReadonlyDb, workspaceId: string, filter: Filter) {
  if (filter !== "attention" && filter !== "all") return null;
  try {
    const reviews = dedupePaybackReviews(await listSharedPaybackReviews(db, workspaceId, { openOnly: filter === "attention" }));
    if (!reviews.length) return null;
    const [people, shares, allocations] = await Promise.all([
      listSharedExpensePeople(db, workspaceId),
      listPersonLines(db, workspaceId),
      reviews.some(review => review.status === "confirmed" || review.status === "needs_fix") ? Promise.all([listSharedPaybackAllocations(db, workspaceId), listLoanRepayments(db, workspaceId)]).then(links => links.flat()) : [],
    ]);
    return { reviews, people, shares, allocations };
  } catch { return "unavailable" as const; }
}

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const requested = (await searchParams).filter;
  const filter: Filter = requested && requested in FILTERS ? requested as Filter : "all";
  const attention = filter === "attention";
  return <main className="mx-auto w-full max-w-[1400px] space-y-6 px-4 py-6 sm:px-8 lg:py-8">
    <header className="flex flex-col gap-1">
      <p className="eyebrow">{attention ? "Activity log" : "Imports · reviews · chats"}</p>
      <h1 className="page-title">{attention ? "Needs attention" : "Activity log"}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{attention ? "Items waiting for a decision or needing a retry." : "Recent imports, reviews and chats."}</p>
    </header>
    <nav aria-label="Activity filters" className="flex flex-wrap gap-2 max-lg:flex-nowrap max-lg:overflow-x-auto [&>*]:shrink-0">{Object.entries(FILTERS).map(([key, label]) =>
      <Link key={key} href={key === "all" ? "/ai/activity" : `/ai/activity?filter=${key}`} aria-current={filter === key ? "page" : undefined}
        className={`inline-flex items-center rounded-full border px-3.5 py-1.5 text-sm max-lg:min-h-9 ${filter === key ? "border-brand bg-brand text-white" : "border-border bg-card hover:bg-muted"}`}>{label}</Link>)}</nav>
    <Suspense fallback={<div role="status"><span className="sr-only">Loading activity…</span><SkeletonTable rows={3} /></div>}>
      <ActivityFeed filter={filter} context={context} />
    </Suspense>
  </main>;
}

async function ActivityFeed({ filter, context }: { filter: Filter; context: Awaited<ReturnType<typeof requireWorkspace>> }) {
  const { supabase, workspace } = context;
  const wants = (kind: Kind) => filter === "all" || filter === "attention" || filter === kind;
  const none = Promise.resolve({ data: null, error: null, count: 0 });
  const attention = filter === "attention";
  const heldCards = attention
    ? Promise.resolve(supabase.from("agent_proposals").select("id, title, chat_request_id").eq("workspace_id", workspace.id).in("status", ["proposed", "failed"]).not("chat_request_id", "is", null).order("created_at", { ascending: false }).limit(1000))
    : none;
  const loadRequests = async () => {
    const query = supabase.from("chat_requests").select("id, conversation_id, status, error, usage, answer, created_at, updated_at, attention_dismissed_at").eq("workspace_id", workspace.id).order("created_at", { ascending: false });
    if (!attention) return query.limit(30);
    const { data } = await heldCards;
    const heldRequests = [...new Set((data ?? []).map(row => row.chat_request_id as string).filter(Boolean))].slice(0, 100);
    const failedClause = "and(status.eq.failed,attention_dismissed_at.is.null)";
    return query.or(heldRequests.length ? `${failedClause},id.in.(${heldRequests.join(",")})` : failedClause).limit(100);
  };

  const [imports, jobs, conversations, requests, held, homeCards, paybacks, agents] = await Promise.all([
    wants("imports") ? (query => attention ? query.or("and(status.eq.failed,attention_dismissed_at.is.null),review_rows.gt.0,classification_review_rows.gt.0").limit(100) : query.limit(20))(supabase.from("imports")
      .select("id, filename, status, total_rows, new_rows, matched_rows, review_rows, classification_review_rows, rejected_rows, error, attention_dismissed_at, created_at")
      .eq("workspace_id", workspace.id).neq("status", "undone").order("created_at", { ascending: false })) : none,
    wants("analyses") ? (query => attention ? query.eq("status", "failed").is("attention_dismissed_at", null).limit(100) : query.limit(20))(supabase.from("background_jobs")
      .select("id, status, stage, error, attention_dismissed_at, created_at, updated_at")
      .eq("workspace_id", workspace.id).eq("kind", "financial_review").order("created_at", { ascending: false })) : none,
    !attention && wants("chats") ? supabase.from("conversations").select("id, title, created_at").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(20) : none,
    wants("chats") ? loadRequests() : none,
    heldCards,
    attention ? supabase.from("agent_proposals").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).is("run_id", null).is("chat_request_id", null).in("kind", STANDALONE_KINDS).in("status", ["proposed", "failed"]) : none,
    loadPaybackActivity(supabase, workspace.id, filter),
    !attention && wants("agents") ? supabase.from("mcp_activity").select("id, tool, summary, status, href, undo, created_at, mcp_connections(name)").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(filter === "agents" ? 100 : 20) : none,
  ]);

  const jobIds = !attention && wants("analyses") ? (jobs.data ?? []).map(row => row.id as string) : [];
  const failedChatRows = (requests.data ?? []).filter(row => row.status === "failed" && !row.attention_dismissed_at);
  const failedConversations = [...new Set(failedChatRows.map(row => row.conversation_id as string))].slice(0, 100);

  const [saved, recoveredChats] = await Promise.all([
    jobIds.length ? supabase.from("saved_analyses").select("job_id, title").eq("workspace_id", workspace.id).in("job_id", jobIds) : none,
    failedConversations.length ? supabase.from("chat_requests").select("conversation_id, created_at, regenerates").eq("workspace_id", workspace.id).eq("status", "completed").in("conversation_id", failedConversations).order("created_at", { ascending: false }).limit(200) : none,
  ]);

  const recoveredByConversation = new Map<string, string>();
  const regeneratedIds = new Set<string>();
  for (const row of (recoveredChats.data ?? []) as { conversation_id: string; created_at: string; regenerates: string | null }[]) {
    if (row.regenerates) regeneratedIds.add(row.regenerates);
    const latest = recoveredByConversation.get(row.conversation_id);
    if (!latest || row.created_at > latest) recoveredByConversation.set(row.conversation_id, row.created_at);
  }
  const isUnresolvedChatFailure = (row: { id: string; conversation_id: string; status: string; created_at?: string; updated_at: string; attention_dismissed_at?: string | null }) => {
    if (row.status !== "failed" || row.attention_dismissed_at) return false;
    if (regeneratedIds.has(row.id)) return false;
    const completedAt = recoveredByConversation.get(row.conversation_id);
    const failedAt = row.created_at ?? row.updated_at;
    return !completedAt || completedAt <= failedAt;
  };

  const openByRequest = new Map<string, { id: string; title: string }[]>();
  const openIds = new Map<string, string>();
  for (const row of (held.data ?? []) as { id: string; title?: string; chat_request_id?: string | null }[]) {
    openIds.set(row.id, row.title ?? "");
    if (row.chat_request_id) {
      const list = openByRequest.get(row.chat_request_id) ?? [];
      list.push({ id: row.id, title: row.title ?? "" });
      openByRequest.set(row.chat_request_id, list);
    }
  }
  const answerCards = new Map((requests.data ?? []).map(row => [row.id, row.status === "completed" ? answerCardIds(row.answer) : []]));
  const missingCardIds = [...new Set([...answerCards.values()].flat())].filter(id => !openIds.has(id));
  const openResults = [];
  for (let offset = 0; offset < missingCardIds.length; offset += CHUNK) {
    const chunk = await supabase.from("agent_proposals").select("id, title").eq("workspace_id", workspace.id).in("id", missingCardIds.slice(offset, offset + CHUNK)).in("status", ["proposed", "failed"]);
    openResults.push(chunk);
    for (const row of (chunk.data ?? []) as { id: string; title?: string }[]) openIds.set(row.id, row.title ?? "");
  }
  const requestCards = (id: string) => {
    const seen = new Map<string, string>();
    for (const card of openByRequest.get(id) ?? []) seen.set(card.id, card.title);
    for (const cardId of answerCards.get(id) ?? []) if (openIds.has(cardId) && !seen.has(cardId)) seen.set(cardId, openIds.get(cardId) ?? "");
    return [...seen.values()];
  };
  const waiting = (id: string) => requestCards(id).length;
  const subject = (id: string) => { const first = requestCards(id).find(Boolean); return first ? truncate(first, 120) : null; };
  const errors = [held, imports, jobs, saved, conversations, requests, recoveredChats, homeCards, agents, ...openResults].map(result => result.error).filter(Boolean);
  const titles = new Map((saved.data ?? []).map(row => [row.job_id, row.title]));
  const homeWaitingCount = attention ? (homeCards.count ?? 0) : 0;

  const items: Item[] = [
    ...(imports.data ?? []).map(row => {
      const review = row.review_rows + (row.classification_review_rows ?? 0);
      const failed = row.status === "failed";
      const needsReview = row.status === "completed" && review > 0;
      const unresolvedFailure = failed && !row.attention_dismissed_at;
      return {
        key: `import:${row.id}`, kind: "imports" as const, at: row.created_at, badge: "Import", title: row.filename,
        detail: failed ? truncate(row.error) || "Import failed."
          : needsReview ? `${review} ${review === 1 ? "row" : "rows"} to review`
          : row.status === "completed" ? `${row.new_rows} added · ${row.total_rows} total` : "Processing…",
        href: needsReview ? `/import/${row.id}/review` : "/import",
        attention: unresolvedFailure || needsReview,
        state: failed ? "Failed" : needsReview ? "Needs review" : row.status === "completed" ? "Completed" : "In progress",
        action: failed ? "Open imports" : needsReview ? "Review rows" : undefined,
        dismiss: unresolvedFailure ? { kind: "import" as const, id: row.id } : undefined,
      };
    }),
    ...(agents.data ?? []).map(row => ({
      key: `agent:${row.id}`, kind: "agents" as const, at: row.created_at, badge: "Agent", title: row.summary, detail: `${row.mcp_connections.name} · ${row.tool}`,
      href: row.href ?? "/ai/activity?filter=agents", attention: false, state: AGENT_STATE[row.status] ?? row.status, undo: row.status === "done" && row.undo ? row.id : undefined,
    })),
    ...(jobs.data ?? []).map(row => {
      const unresolvedFailure = row.status === "failed" && !row.attention_dismissed_at;
      return {
        key: `analysis:${row.id}`, kind: "analyses" as const, at: row.updated_at ?? row.created_at, badge: "Review",
        title: titles.get(row.id) ?? "Financial review",
        detail: row.status === "failed" ? "Stopped before finishing." : "",
        href: attention ? `/ai/activity/${row.id}?from=attention` : `/ai/activity/${row.id}`,
        attention: unresolvedFailure,
        state: JOB_STATE[row.status] ?? "In progress",
        action: row.status === "completed" ? "Open" : row.status === "failed" ? "View error" : "Progress",
        dismiss: unresolvedFailure ? { kind: "analysis" as const, id: row.id } : undefined,
      };
    }),
    ...(conversations.data ?? []).map(row => ({
      key: `conversation:${row.id}`, kind: "chats" as const, at: row.created_at, badge: "Chat", title: row.title,
      detail: "", href: `/ai?conversation=${row.id}`, attention: false, quiet: true, state: "Chat", action: "Open",
    })),
    ...(requests.data ?? []).map(row => {
      const openCount = waiting(row.id);
      const unresolvedFailure = isUnresolvedChatFailure(row);
      return {
        key: `chat:${row.id}`, kind: "chats" as const, at: row.updated_at, badge: "Chat",
        title: openCount ? subject(row.id) ?? `Chat reply · ${openCount} ${openCount === 1 ? "card" : "cards"} waiting for you` : `Chat reply ${row.status}`,
        detail: unresolvedFailure ? "Reply failed. Open the chat to retry." : openCount > 1 ? `${openCount} cards waiting` : filter === "chats" && row.usage ? usageLabel(row.usage as ReportedUsage) : "",
        state: row.status === "failed" ? "Failed" : openCount ? "Ready to review" : row.status === "completed" ? "Completed" : "In progress",
        action: openCount ? "Review in chat" : "Open chat",
        href: `/ai?conversation=${row.conversation_id}`,
        attention: unresolvedFailure || openCount > 0,
        quiet: !unresolvedFailure && !openCount,
        dismiss: unresolvedFailure ? { kind: "chat" as const, id: row.id } : undefined,
      };
    }),
  ];
  const matching = items.filter(item => filter === "attention" ? item.attention : filter === "all" ? !item.quiet : item.kind === filter).sort((a, b) => b.at.localeCompare(a.at));
  const visible = attention ? matching : matching.slice(0, 50);
  const day = (iso: string) => new Date(iso).toLocaleDateString(workspace.locale, { timeZone: workspace.timezone, dateStyle: "medium" });
  const groups = visible.reduce((map, item) => map.set(day(item.at), [...(map.get(day(item.at)) ?? []), item]), new Map<string, Item[]>());

  return <>
    {errors.length > 0 && <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-danger">Could not load part of this activity. <Link className="underline" href={filter === "all" ? "/ai/activity" : `/ai/activity?filter=${filter}`}>Try again</Link></p>}
    {paybacks === "unavailable" && <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-danger">Could not load payback questions. <Link className="underline" href={filter === "all" ? "/ai/activity" : `/ai/activity?filter=${filter}`}>Try again</Link></p>}
    {jobs.data?.some(row => row.status === "queued" || row.status === "running") && <AutoRefresh />}
    {attention && homeWaitingCount > 0 && <section aria-label="Waiting on Overview" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ai-border bg-ai-soft p-4">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{homeWaitingCount} {homeWaitingCount === 1 ? "decision" : "decisions"} waiting on Overview</p>
        <p className="mt-0.5 text-sm text-muted-foreground">Recurring payments, transfers and other cards ready to review.</p>
      </div>
      <Link href="/" className="inline-flex min-h-9 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90">Review on Overview</Link>
    </section>}
    {attention && (imports.data?.length === 100 || jobs.data?.length === 100 || requests.data?.length === 100) && <p className="text-xs text-muted-foreground">Showing the latest 100 of each kind.</p>}
    {!attention && (matching.length > 50 || (imports.data?.length === 20 || jobs.data?.length === 20 || conversations.data?.length === 20)) && <p className="text-xs text-muted-foreground">Showing recent activity. Unresolved items are under <Link className="underline" href="/ai/activity?filter=attention">Needs attention</Link>.</p>}
    {!errors.length && !visible.length && !homeWaitingCount && paybacks === null && <p className="text-muted-foreground">{filter === "attention" ? "Nothing needs your attention." : filter !== "all" ? <>{EMPTY[filter]} <Link className="underline" href="/ai/activity">See all activity</Link></> : <>No activity yet. <Link className="underline" href="/import">Import a statement</Link> or run a review from <Link className="underline" href="/ai">AI</Link>.</>}</p>}
    {paybacks && paybacks !== "unavailable" && [true, false].map(pending => {
      const reviews = paybacks.reviews.filter(review => (review.status === "pending" || review.status === "needs_fix") === pending);
      const label = pending ? "Payback questions" : "Payback history";
      return reviews.length > 0 && <section key={label} aria-label={label} className="space-y-2">
        <h2 className="eyebrow">{label}</h2>
        {reviews.map(review => <div key={`${review.paymentId}:${review.paymentVersion}`} className="rounded-xl border border-border bg-card px-5 py-4">
          <PaybackReview review={review} people={paybacks.people} shares={paybacks.shares} allocations={paybacks.allocations.filter(allocation => allocation.paymentId === review.paymentId)} locale={workspace.locale} />
        </div>)}
      </section>;
    })}
    {[...groups].map(([label, entries]) => <section key={label} aria-label={label} className="space-y-2">
      <h2 className="eyebrow">{label}</h2>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{entries.map(item =>
        <li key={item.key} className="flex items-center gap-3 px-5 py-4 hover:bg-muted/40">
          <Link href={item.href} className="flex min-w-0 flex-1 items-start gap-3">
            <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${item.attention ? "bg-warning" : "bg-border"}`} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="line-clamp-2 min-w-0 font-medium">{item.title}</span>
                <span className="text-xs text-muted-foreground">{item.state} · {item.badge} · {new Date(item.at).toLocaleTimeString(workspace.locale, { timeZone: workspace.timezone, timeStyle: "short" })}</span>
              </span>
              {item.detail && <span className="mt-0.5 block text-sm text-muted-foreground">{item.detail}</span>}
              {item.action && <span className="mt-1 inline-block text-xs font-medium text-foreground underline underline-offset-2">{item.action}</span>}
            </span>
          </Link>
          {item.undo && <UndoAgentChange id={item.undo} />}
          {item.dismiss && <DismissAttention kind={item.dismiss.kind} id={item.dismiss.id} />}
        </li>)}</ul>
    </section>)}
  </>;
}
