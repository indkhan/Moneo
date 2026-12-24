"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { LoaderCircle } from "lucide-react";
import { control, fieldLabel, ghostButton, primaryButton, quietLink, textarea } from "@/components/form-styles";
import { displayFormat } from "@/lib/display-format";
import { usePolling } from "@/lib/use-polling";
import {resolveReviewRequest, type ReviewRequest} from "@/lib/finance/review-request";
import type {ReviewProgress} from "@/lib/finance/review-controller";
import {calendarDate} from "@/lib/finance/calendar";
import type { ReviewFreshness } from "@/lib/finance/review-freshness";
import { AiMessage } from "@/components/ai-message";
import { ReviewVerification } from "@/components/review-verification";

type Review = { id: string; created_at?: string; status: string; stage: string; cancel_requested?: boolean; error: string | null; review_request?: ReviewRequest; review_progress?: ReviewProgress; analysis?: { title: string; body: string; evidence: unknown; created_at: string; freshness: ReviewFreshness } | null };

const label = (value: string) => { const text = value.replaceAll("_", " "); return text[0].toUpperCase() + text.slice(1); };

export function datesProblem(value: (name: string) => string) {
  for (const [from, to, label] of [["from", "to", "Review period"], ["comparisonFrom", "comparisonTo", "Compare with"]] as const) {
    if (!value(from) && !value(to)) continue;
    if (!value(from)) return { field: from, message: `${label}: enter a start date as well.` };
    if (!value(to)) return { field: to, message: `${label}: enter an end date as well.` };
    if (value(from) > value(to)) return { field: to, message: `${label}: the end date is before the start date.` };
  }
  return null;
}

export function AnalysisPanel({ locale, timezone }: { locale: string; timezone: string }) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [jobs, setJobs] = useState<Review[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    fetch("/api/analysis").then(response => { if (!response.ok) throw new Error(); return response.json(); }).then((jobs: Review[]) => {
      if (Array.isArray(jobs)) { setJobs(jobs); if (jobs[0]) setJobId(jobs[0].id); }
    }).catch(() => setError("Could not load your past reviews. You can still start a new one."));
  }, []);

  const running = review?.status === "queued" || review?.status === "running";
  const refresh = async (signal: AbortSignal) => {
    try {
      const response = await fetch(`/api/analysis/${jobId}`, { signal });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!signal.aborted) { setReview(data); setLost(false); }
    } catch { if (!signal.aborted) setLost(true); }
  };
  usePolling(refresh, 3000, !!jobId && (running || (!review && !lost)), { immediate: true });

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const problem = datesProblem(name => String(fields.get(name) ?? "").trim());
    if (problem) { setError(problem.message); (event.currentTarget.elements.namedItem(problem.field) as HTMLElement | null)?.focus(); return; }
    setBusy(true); setError("");
    try {
      const text = (name: string) => String(fields.get(name) ?? "").trim();
      const planning = text("planning");
      const selected = resolveReviewRequest({version: 1, question: text("question"), focus: text("focus"), output: text("output"),
        ...(planning === "goals" ? {planningViews: [{view: "goals"}]} : planning === "7" || planning === "30" ? {planningViews: [{view: "forecast", input: {horizonDays: Number(planning)}}]} : {})}, calendarDate(new Date(), timezone));
      const investigation = {...selected, query: {...selected.query,
        ...(text("from") || text("to") ? {period: {from: text("from"), to: text("to")}, comparison: undefined} : {}),
        ...(text("comparisonFrom") || text("comparisonTo") ? {comparison: {from: text("comparisonFrom"), to: text("comparisonTo")}} : {})}};
      const response = await fetch("/api/analysis", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: crypto.randomUUID(), investigation }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not start review");
      setJobId(data.jobId); setReview({ id: data.jobId, status: data.status, stage: data.status, error: null, review_request: investigation });
      setJobs(current => [{ id: data.jobId, created_at: new Date().toISOString(), status: data.status, stage: data.status, error: null }, ...current.filter(job => job.id !== data.jobId)].slice(0, 20));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not start review"); }
    finally { setBusy(false); }
  }

  async function cancel() {
    if (!jobId) return;
    const response = await fetch(`/api/analysis/${jobId}`, { method: "DELETE" }).catch(() => null);
    if (!response?.ok) setError("Could not stop this review. Try again.");
    else { const data = await response.json(); setReview(current => current && (data.status === "cancel_requested"
      ? { ...current, cancel_requested: true, stage: "cancel_requested" }
      : { ...current, status: data.status, stage: data.status })); }
  }

  const { dateTime, date } = displayFormat(locale, timezone);
  const progress = review?.review_progress, asked = review?.review_request;
  return <section aria-label="Deep review">
    <form onSubmit={start} className="grid grid-cols-2 gap-x-3 gap-y-4">
      <label className={`${fieldLabel} col-span-2`}>Question<textarea name="question" required maxLength={2000} rows={2} defaultValue="Review my finances" className={`${textarea} [field-sizing:content]`} /></label>
      <label className={`${fieldLabel} col-span-2`}>Focus<input name="focus" maxLength={500} placeholder="Subscriptions" className={control} /></label>
      <label className={fieldLabel}>From<input name="from" type="date" className={control} /></label>
      <label className={fieldLabel}>To<input name="to" type="date" className={control} /></label>
      <label className={fieldLabel}>Compare from<input name="comparisonFrom" type="date" className={control} /></label>
      <label className={fieldLabel}>Compare to<input name="comparisonTo" type="date" className={control} /></label>
      <label className={fieldLabel}>Include<select name="planning" className={control}><option value="">Spending only</option><option value="goals">Goals</option><option value="7">7-day forecast</option><option value="30">30-day forecast</option></select></label>
      <label className={fieldLabel}>Result<select name="output" className={control}><option value="answer">Short answer</option><option value="report">Full report</option></select></label>
      <button type="submit" disabled={busy} className={`${primaryButton} justify-self-start`}>{busy ? "Starting…" : "Run review"}</button>
    </form>
    {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
    {jobs.length > 0 && <div className="mt-8 flex items-center gap-2"><select aria-label="Saved reviews" value={jobId ?? ""} onChange={event => { setReview(null); setJobId(event.target.value); }} className={`${control} min-w-0 flex-1`}>{jobs.map(job => <option key={job.id} value={job.id}>{job.created_at ? `${dateTime(job.created_at)}` : "Just now"}{job.status === "completed" ? "" : ` · ${label(job.status)}`}</option>)}</select>{jobs.length === 20 && <Link href="/ai/activity?filter=analyses" className={quietLink}>Older</Link>}</div>}
    {lost && <p role="alert" className="mt-3 text-sm text-danger">Lost contact with this review. <button type="button" onClick={() => setLost(false)} className="underline">Check again</button></p>}
    {review && <div className="mt-5">
      {review.status !== "completed" && <p role="status" className="flex items-center gap-2 text-sm">{running && <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />}{review.cancel_requested && running ? "Stopping…" : review.status === "canceled" ? "Stopped" : running && progress ? `Checked ${progress.queries.length} of ${progress.request.budget.maxQueries}` : label(review.status)}
        {running && !review.cancel_requested && <button type="button" onClick={cancel} className={`${ghostButton} ml-auto`}>Stop</button>}</p>}
      {asked && <p className="mt-1 text-[13px] text-muted-foreground">{asked.question} · {date(asked.query.period.from)} – {date(asked.query.period.to)}</p>}
      {progress?.limitations.map((limitation, index) => <p key={index} className="mt-1 text-[13px] text-muted-foreground">{limitation}</p>)}
      {review.error && <p role="alert" className="mt-2 text-sm text-danger">{review.error}</p>}
      {review.analysis && <article className="mt-6"><h3 className="text-lg font-semibold tracking-[-0.02em]">{review.analysis.title}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{dateTime(review.analysis.created_at)}{review.analysis.freshness.status !== "current" && <span title={review.analysis.freshness.reason} className="ml-2 text-warning">Out of date</span>}</p>
        <div className="mt-4"><AiMessage content={review.analysis.body} /></div><ReviewVerification evidence={review.analysis.evidence} />
        <details className="mt-4 text-xs text-muted-foreground"><summary className="cursor-pointer">Raw evidence</summary><pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-words">{JSON.stringify(review.analysis.evidence, null, 2)}</pre></details></article>}
    </div>}
  </section>;
}
