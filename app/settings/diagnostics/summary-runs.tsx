"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { ghostButton } from "@/components/form-styles";
import { usePolling } from "@/lib/use-polling";
import { displayFormat } from "@/lib/display-format";

export type SummaryRun = { id: string; job_id: string; cadence: string; period_start: string; status: string; stage: string; error: string | null };

const STALE_AFTER_FAILED_POLLS = 3;

export function SummaryRuns({ initial, locale }: { initial: SummaryRun[]; locale: string }) {
  const [runs, setRuns] = useState(initial), [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const failures = useRef(0);
  const active = runs.some(run => ["queued", "running"].includes(run.status));
  const { date } = displayFormat(locale);
  usePolling(async signal => {
    let failed = false;
    const updated = await Promise.all(runs.map(async run => {
      if (!["queued", "running"].includes(run.status)) return run;
      try {
        const response = await fetch(`/api/analysis/${run.job_id}`, { signal });
        if (!response.ok) { failed = true; return run; }
        const job = await response.json();
        return { ...run, status: job.status, stage: job.stage, error: job.error };
      } catch { failed = true; return run; }
    }));
    if (signal.aborted) return;
    failures.current = failed ? failures.current + 1 : 0;
    setStale(failures.current >= STALE_AFTER_FAILED_POLLS);
    setRuns(updated);
  }, 5000, active);
  async function stop(jobId: string) {
    try {
      const response = await fetch(`/api/analysis/${jobId}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Summary could not be stopped");
      setRuns(current => current.map(run => run.job_id === jobId ? { ...run, stage: "stopping" } : run));
    } catch { setError("Summary could not be stopped; try again"); }
  }
  return <div className="text-sm">
    {!runs.length && <p className="py-2 text-muted-foreground">None yet</p>}
    {stale && <p role="alert" className="py-2 text-warning">Updates are not coming through. <button type="button" onClick={() => location.reload()} className="underline">Reload</button></p>}
    <ul>{runs.map(run => {
      const working = ["queued", "running"].includes(run.status), name = <span className="min-w-0 flex-1 truncate"><span className="capitalize">{run.cadence}</span> <span className="text-muted-foreground">from {date(run.period_start)}</span></span>;
      return <li key={run.id}><div className="flex min-h-9 items-center gap-3">
        {run.status === "completed" ? <Link className="min-w-0 flex-1 truncate underline-offset-4 hover:underline" href={`/ai/activity/${run.job_id}`}><span className="capitalize">{run.cadence}</span> <span className="text-muted-foreground">from {date(run.period_start)}</span></Link> : name}
        <span aria-live="polite" title={run.error ?? undefined} className={`text-[13px] ${run.status === "failed" ? "text-danger" : "text-muted-foreground"}`}>{working ? run.stage.replaceAll("_", " ") : run.status}</span>
        {working && <button type="button" className={ghostButton} disabled={run.stage === "stopping"} onClick={() => stop(run.job_id)}>Stop</button>}</div></li>;
    })}</ul>
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>;
}
