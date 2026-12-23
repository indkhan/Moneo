import Link from "next/link";
import { segment, segmentedGroup } from "@/components/segmented";
import { Drawer } from "@/components/ui/drawer";
import { Figure, Figures } from "@/components/ui/figure";
import { Columns, quietAction } from "@/components/ui/page";
import { summarizeUsage, usageSince, usageWindows, type UsageLedgerRow, type UsageWindow } from "@/lib/ai/usage";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { sourceLabel, taskLabel } from "./labels";
import { UsageBreakdown } from "./usage-chart";
import { UsagePlot } from "./usage-plot";

const ROW_LIMIT = 10_000;
const RECENT = 50;
const WINDOW_LABELS: Record<UsageWindow, string> = { "7d": "7 days", "30d": "30 days", all: "All" };
const PROVIDERS = [["OpenAI", "https://platform.openai.com/usage"], ["Claude", "https://claude.ai/settings/usage"], ["OpenRouter", "https://openrouter.ai/activity"]] as const;
type LedgerRow = UsageLedgerRow & { id: string; conversation_id: string | null; job_id: string | null; agent_run_id: string | null; error_kind: string | null };

function callLink(row: LedgerRow) {
  if (row.conversation_id) return `/ai?conversation=${row.conversation_id}`;
  if (row.job_id) return `/ai/activity/${row.job_id}`;
  if (row.agent_run_id) return `/ai/agents/${row.agent_run_id}`;
  return null;
}

export function UsagePeriod({ window }: { window: UsageWindow }) {
  return <nav aria-label="Usage period" className={segmentedGroup}>{usageWindows.map(value =>
    <Link key={value} href={`?usage=${value}#usage`} scroll={false} aria-current={value === window ? "page" : undefined} className={segment(value === window)}>{WINDOW_LABELS[value]}</Link>)}</nav>;
}

export async function AiUsage({ window }: { window: UsageWindow }) {
  const { supabase, workspace, settings } = await requireWorkspace();
  const since = usageSince(window);
  const base = supabase.from("ai_usage").select("id, created_at, task, model_id, source, status, error_kind, input_tokens, output_tokens, reasoning_tokens, cached_input_tokens, audio_seconds, duration_ms, conversation_id, job_id, agent_run_id")
    .eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(ROW_LIMIT);
  const { data, error } = await (since ? base.gte("created_at", since) : base);
  if (error || !data) return <p role="alert" className="text-sm text-danger">AI usage could not be loaded</p>;
  if (!data.length) return <p className="text-sm text-muted-foreground">No AI calls in this period</p>;
  const rows = data as LedgerRow[], { totals, byDay, byTask, byModel, bySource } = summarizeUsage(rows, settings.timezone);
  const number = new Intl.NumberFormat(workspace.locale), short = new Intl.NumberFormat(workspace.locale, { notation: "compact", maximumFractionDigits: 1 });
  const seconds = (ms: number | null) => ms === null ? "—" : `${number.format(Math.round(ms / 100) / 10)} s`;
  const { dateTime } = displayFormat(workspace.locale, settings.timezone);
  const notes = [totals.unreported ? `${number.format(totals.unreported)} without a count from the provider` : "", rows.length === ROW_LIMIT ? `latest ${number.format(ROW_LIMIT)} calls` : ""].filter(Boolean).join(" · ");
  return <div className="grid grid-cols-1 gap-8">
    <Figures>
      <Figure size="small" label="Calls" value={number.format(totals.requests)} note={totals.failures ? <span className="text-danger">{number.format(totals.failures)} failed</span> : undefined} />
      <Figure size="small" label="Tokens in" value={short.format(totals.input_tokens)} />
      <Figure size="small" label="Tokens out" value={short.format(totals.output_tokens)} note={totals.reasoning_tokens ? `${short.format(totals.reasoning_tokens)} thinking` : undefined} />
      <Figure size="small" label="Average time" value={seconds(totals.average_duration_ms)} />
      {totals.audio_seconds > 0 && <Figure size="small" label="Audio" value={`${number.format(Math.round(totals.audio_seconds / 60))} min`} />}
    </Figures>
    <UsagePlot locale={workspace.locale} bars={byDay.map(day => ({ label: day.day, input: day.input_tokens, output: day.output_tokens }))} />
    <Columns>
      <UsageBreakdown title="By task" groups={byTask.map(group => ({ ...group, key: taskLabel(group.key) }))} locale={workspace.locale} />
      <div className="grid grid-cols-1 content-start gap-8"><UsageBreakdown title="By model" groups={byModel} locale={workspace.locale} /><UsageBreakdown title="By provider" groups={bySource.map(group => ({ ...group, key: sourceLabel(group.key) }))} locale={workspace.locale} /></div>
    </Columns>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
      <Drawer trigger="Recent calls" triggerClassName={`${quietAction} -ml-2`} title="Recent calls" wide><ul className="divide-y divide-border text-sm">{rows.slice(0, RECENT).map(row => {
        const link = callLink(row), used = row.input_tokens === null && row.output_tokens === null ? row.audio_seconds === null ? "no count" : `${number.format(Number(row.audio_seconds))} s audio` : `${row.input_tokens === null ? "?" : number.format(row.input_tokens)} in · ${row.output_tokens === null ? "?" : number.format(row.output_tokens)} out`;
        return <li key={row.id} className="py-2.5"><p className="flex justify-between gap-3">{link ? <Link href={link} className="truncate font-medium underline-offset-4 hover:underline">{taskLabel(row.task)}</Link> : <span className="truncate font-medium">{taskLabel(row.task)}</span>}
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{dateTime(row.created_at)}</span></p>
          <p className="text-xs tabular-nums text-muted-foreground">{row.model_id} · {sourceLabel(row.source)} · {used} · {seconds(row.duration_ms)}{row.status !== "succeeded" && <span className={row.status === "failed" ? "text-danger" : ""}> · {row.status === "canceled" ? "stopped" : `failed${row.error_kind ? ` (${row.error_kind})` : ""}`}</span>}</p></li>;
      })}</ul></Drawer>
      {notes && <span>{notes}</span>}
      <span className="sm:ml-auto">Costs: {PROVIDERS.map(([name, href], index) => <span key={name}>{index > 0 && " · "}<a href={href} target="_blank" rel="noreferrer" className="underline-offset-4 hover:text-foreground hover:underline">{name}</a></span>)}</span>
    </div>
  </div>;
}
