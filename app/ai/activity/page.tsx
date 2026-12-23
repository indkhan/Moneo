import { Bot, FileText, Landmark, MessageCircle, ScanSearch, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { chip, outlineButton } from "@/components/form-styles";
import { SkeletonTable } from "@/components/skeleton";
import { Empty, Page, PageHeader } from "@/components/ui/page";
import { usageLabel, type ReportedUsage } from "@/lib/ai/usage";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { listLoanRepayments, listPersonLines, listSharedExpensePeople, listSharedPaybackAllocations, listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { PaybackReview } from "../../money/shared-expenses/payback-review";
import { dedupePaybackReviews } from "../../money/shared-expenses/share-view";
import { UndoAgentChange } from "./undo-agent-change";

export const metadata = { title: "Log" };

const FILTERS = { all: "All", imports: "Imports", analyses: "Reviews", chats: "Chats", agents: "Agents", paybacks: "Paybacks" } as const;
type Filter = keyof typeof FILTERS;
type Item = { key: string; icon: LucideIcon; at: string; title: string; detail: string; href: string; failed?: boolean; quiet?: boolean; undo?: string };
type Context = Awaited<ReturnType<typeof requireWorkspace>>;

const LIMIT = 50;
const SYNC_FILE = / bank sync \d{4}-\d{2}-\d{2}\.csv$/;
const JOB_STATE: Record<string, string> = { queued: "Working", running: "Working", failed: "Failed", canceled: "Stopped" };
const AGENT_STATE: Record<string, string> = { running: "Working", failed: "Failed", suggested: "Suggested", undone: "Undone" };
const address = (filter: Filter) => filter === "all" ? "/ai/activity" : `/ai/activity?filter=${filter}`;

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  let context: Context;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const requested = (await searchParams).filter;
  if (requested === "attention") redirect("/inbox");
  const filter: Filter = requested && requested in FILTERS ? requested as Filter : "all";
  return <Page>
    <PageHeader path="/ai/activity" />
    <nav aria-label="Filter" className="mb-6 flex flex-wrap gap-1.5">{(Object.keys(FILTERS) as Filter[]).map(key =>
      <Link key={key} href={address(key)} aria-current={filter === key ? "page" : undefined} className={chip(filter === key)}>{FILTERS[key]}</Link>)}</nav>
    <Suspense key={filter} fallback={<div role="status"><span className="sr-only">Loading…</span><SkeletonTable rows={8} /></div>}>{filter === "paybacks" ? <Paybacks context={context} /> : <Feed filter={filter} context={context} />}</Suspense>
  </Page>;
}

async function Paybacks({ context: { supabase, workspace } }: { context: Context }) {
  const settled = dedupePaybackReviews(await listSharedPaybackReviews(supabase, workspace.id, {})).filter(review => review.status !== "pending" && review.status !== "needs_fix");
  if (!settled.length) return <Empty>No paybacks yet</Empty>;
  const [people, shares, allocations, repayments] = await Promise.all([listSharedExpensePeople(supabase, workspace.id), listPersonLines(supabase, workspace.id), listSharedPaybackAllocations(supabase, workspace.id), listLoanRepayments(supabase, workspace.id)]);
  const links = [...allocations, ...repayments];
  return <div className="max-w-[860px] divide-y divide-border">{settled.map(review => <div key={`${review.paymentId}:${review.paymentVersion}`} className="py-4">
    <PaybackReview review={review} rates={[]} people={people} shares={shares} allocations={links.filter(link => link.paymentId === review.paymentId)} locale={workspace.locale} /></div>)}</div>;
}

async function Feed({ filter, context: { supabase, workspace } }: { filter: Exclude<Filter, "paybacks">; context: Context }) {
  const wants = (kind: Filter) => filter === "all" || filter === kind, none = Promise.resolve({ data: null, error: null });
  const [imports, jobs, replies, agents] = await Promise.all([
    wants("imports") ? supabase.from("imports").select("id, filename, status, new_rows, review_rows, classification_review_rows, created_at").eq("workspace_id", workspace.id).neq("status", "undone").order("created_at", { ascending: false }).limit(LIMIT) : none,
    wants("analyses") ? supabase.from("background_jobs").select("id, status, updated_at, saved_analyses(title)").eq("workspace_id", workspace.id).eq("kind", "financial_review").order("created_at", { ascending: false }).limit(LIMIT) : none,
    wants("chats") ? supabase.from("chat_requests").select("id, conversation_id, status, usage, updated_at, conversations(title)").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(LIMIT) : none,
    wants("agents") ? supabase.from("mcp_activity").select("id, tool, summary, status, href, undo, created_at, mcp_connections(name)").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(LIMIT) : none,
  ]);
  const failedToLoad = [imports, jobs, replies, agents].some(result => result.error);
  const chats = (replies.data ?? []).filter((row, index, all) => filter === "chats" || all.findIndex(other => other.conversation_id === row.conversation_id) === index);
  const items: Item[] = [
    ...(imports.data ?? []).map(row => {
      const check = row.review_rows + (row.classification_review_rows ?? 0), failed = row.status === "failed", sync = SYNC_FILE.test(row.filename);
      return { key: `import:${row.id}`, icon: sync ? Landmark : FileText, at: row.created_at, title: row.filename.replace(SYNC_FILE, ""), failed, quiet: row.status === "completed" && !row.new_rows && !check,
        detail: failed ? "Failed" : row.status !== "completed" ? "Working" : check ? `${check} to check` : row.new_rows ? `${row.new_rows} new` : "Nothing new",
        href: row.status === "completed" && check ? `/import/${row.id}/review` : `/import#${row.id}` };
    }),
    ...(jobs.data ?? []).map(row => ({ key: `analysis:${row.id}`, icon: ScanSearch, at: row.updated_at, title: [row.saved_analyses].flat()[0]?.title ?? "Deep review", detail: JOB_STATE[row.status] ?? "", failed: row.status === "failed", href: `/ai/activity/${row.id}` })),
    ...chats.map(row => ({ key: `chat:${row.id}`, icon: MessageCircle, at: row.updated_at, title: row.conversations?.title ?? "Chat", failed: row.status === "failed",
      detail: row.status === "failed" ? "Failed" : filter === "chats" && row.usage ? usageLabel(row.usage as ReportedUsage) : "", href: `/ai?conversation=${row.conversation_id}` })),
    ...(agents.data ?? []).map(row => ({ key: `agent:${row.id}`, icon: Bot, at: row.created_at, title: row.summary, detail: [row.mcp_connections.name, AGENT_STATE[row.status]].filter(Boolean).join(" · "), failed: row.status === "failed",
      href: row.href ?? address("agents"), undo: row.status === "done" && row.undo ? row.id : undefined })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, LIMIT);
  const { longDate } = displayFormat(workspace.locale, workspace.timezone), time = new Intl.DateTimeFormat(workspace.locale, { timeStyle: "short", timeZone: workspace.timezone });
  const days = Map.groupBy(items, item => longDate(item.at));
  return <div className="max-w-[860px] space-y-7">
    {failedToLoad && <Empty action={<Link className={outlineButton} href={address(filter)}>Try again</Link>}><span role="alert">Some of this could not be loaded.</span></Empty>}
    {jobs.data?.some(row => row.status === "queued" || row.status === "running") && <AutoRefresh />}
    {!items.length && !failedToLoad && <Empty>Nothing yet</Empty>}
    {[...days].map(([day, entries]) => <section key={day} aria-label={day}>
      <h2 className="mb-1 text-xs text-muted-foreground">{day}</h2>
      <ul>{entries.map(item => <li key={item.key} className="flex items-center gap-3"><Link href={item.href} className="-mx-2.5 flex min-h-10 min-w-0 flex-1 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors hover:bg-muted/70">
        <item.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className={`min-w-0 truncate ${item.quiet ? "text-muted-foreground" : "font-medium"}`}>{item.title}</span>
        <span className={`shrink-0 text-[13px] ${item.failed ? "text-danger" : "text-muted-foreground"}`}>{item.detail}</span>
        <time dateTime={item.at} className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">{time.format(new Date(item.at))}</time></Link>{item.undo && <UndoAgentChange id={item.undo} />}</li>)}</ul>
    </section>)}
  </div>;
}
