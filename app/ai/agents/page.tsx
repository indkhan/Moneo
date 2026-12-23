import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { allPages } from "@/lib/all-pages";
import { AutoRefresh } from "@/components/auto-refresh";
import { outlineButton } from "@/components/form-styles";
import { Empty, listRow, Page, PageHeader, quietAction } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { TeamFlow } from "@/components/team-flow";
import { StartAgentRun } from "./start-run";

export const metadata = { title: "Agents" };

const PAGE = 20;
const STATUS: Record<string, string> = { queued: "Waiting", running: "Running", failed: "Failed", canceled: "Stopped" };
const KINDS = [["categorize", "payee sorted", "payees sorted"], ["recurring", "bill", "bills"], ["finding", "odd charge", "odd charges"], ["budget", "limit", "limits"]] as const;
const TRIGGER: Record<string, string> = { import: "Import", sync: "Bank sync", backlog: "Unsorted payments" };

export default async function AgentRunsPage({ searchParams }: { searchParams: Promise<{ import?: string; before?: string }> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { supabase, workspace } = context;
  const query = await searchParams;
  const importId = z.uuid().safeParse(query.import);
  const before = z.iso.datetime({ offset: true }).safeParse(query.before);
  if (importId.success) {
    const run = await supabase.from("agent_runs").select("id").eq("workspace_id", workspace.id).eq("import_id", importId.data).maybeSingle();
    if (run.data) redirect(`/ai/agents/${run.data.id}`);
  }
  const importRow = importId.success ? await supabase.from("imports").select("status").eq("workspace_id", workspace.id).eq("id", importId.data).maybeSingle() : null;
  const history = supabase.from("agent_runs").select("id, status, trigger, created_at").eq("workspace_id", workspace.id);
  const runs = await (before.success ? history.lt("created_at", before.data) : history).order("created_at", { ascending: false }).limit(PAGE + 1);
  const page = (runs.data ?? []).slice(0, PAGE), ids = page.map(run => run.id);
  const found = ids.length ? await allPages<{ run_id: string | null; kind: string; status: string }>((from, to) => supabase.from("agent_proposals").select("run_id, kind, status").eq("workspace_id", workspace.id).in("run_id", ids).order("id").range(from, to)).catch(() => null) : [];
  const byRun = Map.groupBy(found ?? [], row => row.run_id);
  const { dayMonth, dateTime } = displayFormat(workspace.locale, workspace.timezone);
  const activeRun = !before.success ? page.find(run => run.status === "queued" || run.status === "running") : undefined;
  return <Page>
    <PageHeader path="/ai/agents" actions={activeRun ? <Link href={`/ai/agents/${activeRun.id}`} className={outlineButton}>Watch it work</Link> : <StartAgentRun label="Check now" />} />
    <TeamFlow />
    {importId.success && <div role="status" className="mt-8"><Empty action={<Link href="/import" className={outlineButton}>Import</Link>}>{importRow?.data?.status === "failed" ? "That import failed, so nothing was checked." : <>Starts when the import is in.<AutoRefresh /></>}</Empty></div>}
    <section aria-label="Runs" className="mt-10">
      {runs.error ? <Empty action={<Link href="/ai/agents" className={outlineButton}>Try again</Link>}><span role="alert">Past runs could not be loaded.</span></Empty>
        : !page.length ? <Empty action={<Link href="/import" className={outlineButton}>Import</Link>}>Nothing checked yet</Empty>
        : <ul className="divide-y divide-border">{page.map(run => {
          const rows = byRun.get(run.id) ?? [], waiting = rows.filter(row => row.status === "proposed").length;
          const kinds = KINDS.flatMap(([kind, one, many]) => { const count = rows.filter(row => row.kind === kind).length; return count ? [`${count} ${count === 1 ? one : many}`] : []; });
          return <li key={run.id}><Link href={`/ai/agents/${run.id}`} className={listRow}>
            <time dateTime={run.created_at} title={dateTime(run.created_at)} className="w-16 shrink-0 text-muted-foreground">{dayMonth(run.created_at)}</time>
            <span className="min-w-0 flex-1 truncate">{kinds.join(" · ") || (run.status === "completed" ? <span className="text-muted-foreground">Nothing new</span> : null)}</span>
            {waiting > 0 && <span className="shrink-0 rounded-full bg-lime px-2 py-0.5 text-xs font-medium text-[#14161a]">{waiting} to decide</span>}
            <span className="shrink-0 text-xs text-muted-foreground max-sm:hidden">{TRIGGER[run.trigger] ?? "Started by you"}</span>
            {STATUS[run.status] && <span className={`shrink-0 text-xs ${run.status === "failed" ? "text-danger" : "text-muted-foreground"}`}>{STATUS[run.status]}</span>}
          </Link></li>;
        })}</ul>}
      <div className="mt-2 flex gap-1">{before.success && <Link href="/ai/agents" className={quietAction}>Latest</Link>}{(runs.data?.length ?? 0) > PAGE && <Link href={`/ai/agents?${new URLSearchParams({ before: page.at(-1)?.created_at ?? "" })}`} className={quietAction}>Older</Link>}</div>
    </section>
  </Page>;
}
