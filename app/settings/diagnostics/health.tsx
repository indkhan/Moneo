import Link from "next/link";
import type { ReactNode } from "react";
import { quietAction, Figure, Figures, Columns } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { backendHealth } from "@/lib/service-db";
import { displayFormat } from "@/lib/display-format";
import { isDesktopRuntime, moneoVersion, isSetupVariableSet } from "@/lib/env";
import { segment, segmentedGroup } from "@/components/form-styles";
import { Drawer } from "@/components/ui/drawer";
import { summarizeUsage, usageSince, usageWindows, type UsageLedgerRow, type UsageWindow, type UsageSource, type UsageGroup } from "@/lib/ai/usage";
import { AI_AGENTS, type AiAgent } from "@/lib/settings";
import { LOG_PAGE, listLogs, type LogFilter } from "@/lib/logs/store";
import { LogList, LogRetentionSetting } from "./log-list";
import { dayTime } from "@/lib/finance/calendar";

const JOBS = 8;
function HealthList({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <div className="min-w-0"><div className="flex min-h-8 items-center justify-between gap-3"><h3 className="text-[13px] font-medium text-muted-foreground">{title}</h3>{action}</div>{children}</div>;
}
const Unavailable = () => <p role="alert" className="py-2 text-sm text-danger">Could not be checked</p>;
export async function BackendStatus({ children }: { children: ReactNode }) {
  const checks = await backendHealth();
  return <HealthList title="Services"><ul className="text-sm">
    {checks ? checks.map(check => <HealthRow key={check.name} name={check.name} ok={check.ok} state={check.ok ? `${check.ms} ms` : "Not reachable"} />) : <HealthRow name="Services" ok={false} state="Not set up" />}
    {children}
  </ul></HealthList>;
}
export function AppBuild() {
  return <>{isDesktopRuntime() ? "Desktop app" : "Source installation"}{moneoVersion() ? ` · ${moneoVersion()}` : ""}</>;
}
export async function RecentJobs() {
  const { supabase, workspace, settings } = await requireWorkspace();
  const { dateTime } = displayFormat(workspace.locale, settings.timezone);
  const { data, error } = await supabase.from("background_jobs").select("id, kind, status, stage, error, created_at").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(JOBS);
  return <HealthList title="Background jobs">{error ? <Unavailable /> : !data.length ? <p className="py-2 text-sm text-muted-foreground">None yet</p> : <ul className="text-sm">{data.map(job => {
    const failed = job.status === "failed", name = <span className="min-w-0 flex-1 truncate first-letter:uppercase">{job.kind.replaceAll("_", " ")}</span>, state = <span className={`text-[13px] ${failed ? "text-danger" : "text-muted-foreground"}`}>{job.status}</span>;
    const when = <time dateTime={job.created_at} className="w-32 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{dateTime(job.created_at)}</time>;
    return <li key={job.id}>{job.error ? <details><summary className="flex min-h-9 cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">{name}{state}{when}</summary><p className="break-words pb-2 text-xs text-muted-foreground">{job.error}</p></details>
      : <div className="flex min-h-9 items-center gap-3">{name}{state}{when}</div>}</li>;
  })}</ul>}</HealthList>;
}
export async function Connections() {
  const { supabase, workspace, settings } = await requireWorkspace();
  const { ago } = displayFormat(workspace.locale, settings.timezone);
  const [banks, scalable] = await Promise.all([
    supabase.from("bank_connections").select("id, aspsp_name, status, last_synced_at, last_error").eq("workspace_id", workspace.id).neq("status", "pending"),
    supabase.from("scalable_connections").select("id, status, last_synced_at, last_error").eq("workspace_id", workspace.id).neq("status", "pending").order("last_synced_at", { ascending: false, nullsFirst: false }).limit(1),
  ]);
  const all = [...(banks.data ?? []).map(bank => ({ ...bank, name: bank.aspsp_name })), ...(scalable.data ?? []).map(item => ({ ...item, name: "Scalable Capital" }))];
  const rows = all.filter((row, index) => all.findIndex(other => other.name === row.name && other.last_error === row.last_error && other.status === row.status) === index);
  return <HealthList title="Connections" action={<Link href="/money/accounts#connected" className={quietAction}>Manage</Link>}>
    {banks.error || scalable.error ? <Unavailable /> : !rows.length ? <p className="py-2 text-sm text-muted-foreground">None yet</p> : <ul className="text-sm">{rows.map(row =>
      <HealthRow key={row.id} name={row.name} ok={!row.last_error && row.status === "active"} state={row.last_error ?? (row.status === "active" ? row.last_synced_at ? ago(row.last_synced_at, new Date().toISOString()) : "Not synced yet" : row.status.replaceAll("_", " "))} />)}</ul>}
  </HealthList>;
}

const ITEMS = [
  ["Database access", ["DATABASE_URL"]],
  ["Owner", ["MONEO_OWNER_EMAIL"]],
  ["Encryption", ["BANK_TOKEN_ENCRYPTION_KEY"]],
  ["Background jobs", ["CRON_SECRET"]],
] as const;
export function SetupSecrets() {
  const missing = ITEMS.filter(([, keys]) => !keys.every(key => isSetupVariableSet(key))).map(([label]) => label);
  if (!missing.length) return null;
  return <p role="alert" className="text-sm text-warning">
    Setup is incomplete: {missing.join(", ")}. {isDesktopRuntime() ? "Quit Moneo and open it again." : <>Run <code className="rounded bg-muted px-1">npm run setup</code> again.</>}
  </p>;
}
export function SetupChecks() {
  return ITEMS.map(([label, keys]) => <HealthRow key={label} name={label} ok={keys.every(key => isSetupVariableSet(key))} state={keys.every(key => isSetupVariableSet(key)) ? "Set up" : "Missing"} />);
}
function HealthRow({ name, state, ok }: { name: string; state: string; ok: boolean }) {
  return <li className="flex min-h-9 items-center gap-3"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${ok ? "bg-success" : "bg-danger"}`} /><span className="min-w-0 flex-1 truncate">{name}</span><span className={`max-w-3/5 text-right text-[13px] tabular-nums ${ok ? "text-muted-foreground" : "text-danger"}`}>{state}</span></li>;
}

const ROW_LIMIT = 10_000;
const RECENT = 50;
const WINDOW_LABELS: Record<UsageWindow, string> = { "7d": "7 days", "30d": "30 days", all: "All" };
const PROVIDERS = [["OpenAI", "https://platform.openai.com/usage"], ["Claude", "https://claude.ai/settings/usage"], ["OpenRouter", "https://openrouter.ai/activity"]] as const;
type LedgerRow = UsageLedgerRow & { id: string; conversation_id: string | null; job_id: string | null; agent_run_id: string | null; error_kind: string | null };
function callLink(row: LedgerRow) {
  if (row.conversation_id) return `/ai?conversation=${row.conversation_id}`;
  if (row.job_id) return `/ai/activity/${row.job_id}`;
  if (row.agent_run_id) return "/money/organize";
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

const EXTRA_TASKS: Record<string, string> = {
  insights: "Insight wording", voice_summary: "Voice call summary", voice_realtime: "Voice call (live)",
  voice_transcription: "Live dictation", speech_to_text: "Speech to text", text_to_speech: "Voice sample",
};
const SOURCES: Record<UsageSource, string> = { chatgpt: "ChatGPT plan", claude: "Claude plan", antigravity: "Antigravity plan", openai: "OpenAI key", openrouter: "OpenRouter key", local: "On this computer", unknown: "Not recorded" };
const taskLabel = (task: string) => task in AI_AGENTS ? AI_AGENTS[task as AiAgent].label : EXTRA_TASKS[task] ?? task;
const sourceLabel = (source: string) => SOURCES[source as UsageSource] ?? source;

export async function Logs({ filter }: { filter: LogFilter }) {
  const { supabase, workspace, settings } = await requireWorkspace();
  let entries;
  try { entries = await listLogs(supabase, workspace.id, filter, new Date()); }
  catch { return <p role="alert" className="text-sm text-danger">Logs could not be loaded</p>; }
  return <LogList key={JSON.stringify(filter)} initial={entries} more={entries.length === LOG_PAGE} filter={filter} timeZone={settings.timezone} locale={workspace.locale} retention={<LogRetentionSetting value={settings.log_retention} />} />;
}

const SHOWN = 6;
function UsageBreakdown({ title, groups, locale }: { title: string; groups: UsageGroup[]; locale: string }) {
  const tokens = (group: UsageGroup) => group.input_tokens + group.output_tokens;
  const number = new Intl.NumberFormat(locale), short = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const sorted = [...groups].sort((a, b) => tokens(b) - tokens(a) || b.requests - a.requests), most = Math.max(1, ...sorted.map(tokens));
  const row = (group: UsageGroup) => <li key={group.key} className="py-1.5 text-sm" title={`${number.format(group.input_tokens)} in, ${number.format(group.output_tokens)} out${group.average_duration_ms === null ? "" : `, ${number.format(group.average_duration_ms)} ms on average`}`}>
    <div className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate">{group.key}</span>
      <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{group.failures > 0 && <span className="text-danger">{number.format(group.failures)} failed · </span>}{number.format(group.requests)} {group.requests === 1 ? "call" : "calls"} · <span className="text-foreground">{short.format(tokens(group))}</span></span></div>
    <span aria-hidden="true" className="mt-1.5 block h-1 rounded-full bg-muted"><span className="block h-1 rounded-full bg-foreground" style={{ width: `${tokens(group) / most * 100}%` }} /></span>
  </li>;
  return <div className="min-w-0"><h3 className="mb-1 text-[13px] font-medium text-muted-foreground">{title}</h3>
    <ul>{sorted.slice(0, SHOWN).map(row)}</ul>
    {sorted.length > SHOWN && <details className="group"><summary className="cursor-pointer list-none py-1.5 text-[13px] text-muted-foreground hover:text-foreground group-open:hidden [&::-webkit-details-marker]:hidden">{sorted.length - SHOWN} more</summary><ul>{sorted.slice(SHOWN).map(row)}</ul></details>}
  </div>;
}

type UsageBar = { label: string; input: number; output: number };
const HEIGHT = 140;
function UsagePlot({ bars, locale }: { bars: UsageBar[]; locale: string }) {
  const number = new Intl.NumberFormat(locale), most = Math.max(1, ...bars.map(bar => bar.input + bar.output));
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }), name = (label: string) => day.format(new Date(dayTime(label)));
  const first = bars[0], last = bars.at(-1);
  return <figure>
    <div role="img" aria-label={`Tokens per day. ${bars.map(bar => `${name(bar.label)}: ${number.format(bar.input + bar.output)}`).join("; ")}`} className="flex items-end gap-px" style={{ height: HEIGHT }}>
      {bars.map(bar => <div key={bar.label} title={`${name(bar.label)}: ${number.format(bar.input)} in, ${number.format(bar.output)} out`} className="group flex h-full max-w-16 flex-1 flex-col justify-end hover:bg-muted">
        <span className="block rounded-t-sm bg-chart-output" style={{ height: `${bar.output / most * 100}%` }} /><span className="block bg-chart-input" style={{ height: `${bar.input / most * 100}%` }} /></div>)}
    </div>
    <figcaption className="mt-2 flex items-center gap-4 text-xs text-muted-foreground">
      <span>{first && name(first.label)}{last && last !== first ? ` to ${name(last.label)}` : ""}</span>
      <span className="ml-auto inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2 rounded-full bg-chart-input" />In</span><span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2 rounded-full bg-chart-output" />Out</span>
    </figcaption>
  </figure>;
}
