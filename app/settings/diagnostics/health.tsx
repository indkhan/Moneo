import Link from "next/link";
import type { ReactNode } from "react";
import { quietAction } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { backendHealth } from "@/lib/backend-health";
import { displayFormat } from "@/lib/display-format";
import { cronSecret, isDesktopRuntime, moneoVersion } from "@/lib/env";
import { HealthRow } from "../setup-secrets";
import { SummaryRuns, type SummaryRun } from "./summary-runs";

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

export async function ScheduledSummaries() {
  const { supabase, workspace } = await requireWorkspace();
  const scheduled = await supabase.from("summary_runs").select("id,job_id,cadence,period_start").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(5);
  const jobs = scheduled.data?.length ? await supabase.from("background_jobs").select("id,status,stage,error").eq("workspace_id", workspace.id).in("id", scheduled.data.map(run => run.job_id)) : null;
  if (scheduled.error || jobs?.error) return <HealthList title="Scheduled summaries"><Unavailable /></HealthList>;
  const runs: SummaryRun[] = scheduled.data.map(run => {
    const job = jobs?.data?.find(item => item.id === run.job_id);
    return { ...run, status: job?.status ?? "unknown", stage: job?.stage ?? "unavailable", error: job?.error ?? null };
  });
  return <HealthList title="Scheduled summaries">
    {!cronSecret() && <p className="py-2 text-sm text-warning">Scheduling is not set up</p>}
    <SummaryRuns initial={runs} locale={workspace.locale} />
  </HealthList>;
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
