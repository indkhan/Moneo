import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/auth";
import { aiScopeGuard } from "@/lib/settings";
import { reviewFreshness } from "@/lib/finance/review-freshness";
import { ReviewVerification } from "@/components/review-verification";
import { AiMessage } from "@/components/ai-message";
import { outlineButton } from "@/components/form-styles";
import { Empty, Page, PageHeader } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { AutoRefresh } from "@/components/auto-refresh";

export const metadata = { title: "Saved review" };

function truncate(value: string | null | undefined, max = 280) {
  if (!value) return "";
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export default async function AnalysisActivityDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ from?: string }> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try {
    context = await requireWorkspace();
  } catch {
    redirect("/setup");
  }
  const { id } = await params;
  const fromAttention = (await searchParams)?.from === "attention";
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, workspace, settings } = context;
  const { data: job, error: jobError } = await supabase
    .from("background_jobs")
    .select("id, status, stage, error, created_at, updated_at")
    .eq("workspace_id", workspace.id)
    .eq("kind", "financial_review")
    .eq("id", id)
    .maybeSingle();
  const back = fromAttention ? { label: "Inbox", href: "/inbox" } : { label: "Log", href: "/ai/activity?filter=analyses" };
  if (jobError) return <Page><PageHeader path="/ai/activity" back={back} title="Review" /><Empty action={<Link href={`/ai/activity/${id}`} className={outlineButton}>Try again</Link>}><span role="alert">This review could not be loaded.</span></Empty></Page>;
  if (!job) notFound();
  const { data: analysis, error: analysisError } = job.status === "completed"
    ? await supabase
        .from("saved_analyses")
        .select("id, title, body, evidence, created_at")
        .eq("workspace_id", workspace.id)
        .eq("job_id", id)
        .maybeSingle()
    : { data: null, error: null };
  const evidence = analysis?.evidence as { period?: { from?: string; to?: string } } | null;
  const freshness = analysis ? await reviewFreshness(supabase, workspace, analysis.evidence, settings, aiScopeGuard(settings), new Date()) : null;
  const { date, dateTime } = displayFormat(workspace.locale, workspace.timezone), period = evidence?.period;
  const again = <Link href="/ai#review" className={outlineButton}>Run again</Link>;
  return <Page width="max-w-[860px]">
    <PageHeader path="/ai/activity" back={back} title={analysis?.title ?? "Review"} />
    {!analysis && <Empty action={job.status === "queued" || job.status === "running" ? undefined : again}>{analysisError ? <span role="alert">This review could not be loaded.</span>
      : job.status === "queued" || job.status === "running" ? <span role="status">Working…<AutoRefresh /></span> : job.status === "completed" ? "The report is missing" : job.status === "canceled" ? "Stopped" : "Did not finish"}</Empty>}
    {job.error && <details className="mt-4 text-xs text-muted-foreground"><summary className="cursor-pointer">Details</summary><p className="mt-1 break-words">{truncate(job.error, 500)}</p></details>}
    {analysis && <article>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">{period?.from && period.to && <span>{date(period.from)} – {date(period.to)}</span>}<span>Written {dateTime(analysis.created_at)}</span>
        {freshness && freshness.status !== "current" && <span title={freshness.reason} className="text-warning">Out of date</span>}{freshness && freshness.status !== "current" && again}</p>
      <div className="mt-6 text-[15px]"><AiMessage content={analysis.body} /></div>
      <ReviewVerification evidence={analysis.evidence} from={`/ai/activity/${id}`} />
      {!!analysis.evidence && <details className="mt-4 text-xs text-muted-foreground"><summary className="cursor-pointer">Raw evidence</summary><pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words">{JSON.stringify(analysis.evidence, null, 2)}</pre></details>}
    </article>}
  </Page>;
}
