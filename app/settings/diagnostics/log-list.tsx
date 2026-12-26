"use client";

import { useActionState, useEffect, useMemo, useState, type ReactNode, startTransition } from "react";
import Link from "next/link";
import { Copy, Download } from "lucide-react";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { Drawer } from "@/components/ui/drawer";
import { Empty } from "@/components/ui/page";
import { LOG_AREAS, LOG_AREA_LABELS, LOG_LEVELS, type LogLevel, LOG_RETENTIONS, LOG_RETENTION_LABELS, type LogRetention } from "@/lib/logs/options";
import type { LogEntryView, LogFilter } from "@/lib/logs/store";
import { deleteAllLogsSafely, setLogRetentionSafely } from "./log-actions";

const WINDOW_LABELS = { "1h": "Last hour", "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days", all: "All time" } as const;
const LEVEL_LABELS: Record<LogLevel, string> = { error: "Errors", warn: "Warnings", info: "Info" };
const LEVEL_DOT: Record<LogLevel, string> = { error: "bg-danger", warn: "bg-warning", info: "bg-input" };
function query(filter: LogFilter, extra: Record<string, string> = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filter, ...extra })) if (value) params.set(key, String(value));
  return params.toString();
}
function save(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  URL.revokeObjectURL(url);
}
export function LogList({ initial, more: initialMore, filter, timeZone, locale, retention }: { initial: LogEntryView[]; more: boolean; filter: LogFilter; timeZone: string; locale: string; retention: ReactNode }) {
  const [entries, setEntries] = useState(initial);
  const [more, setMore] = useState(initialMore);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const time = useMemo(() => new Intl.DateTimeFormat(locale, { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }), [locale, timeZone]);

  async function loadOlder() {
    const last = entries.at(-1);
    if (!last) return;
    setLoading(true);
    setProblem(null);
    try {
      const response = await fetch(`/api/logs?${query(filter, { before: last.created_at })}`);
      if (!response.ok) throw new Error("Older logs could not be loaded. Try again.");
      const page = await response.json() as { entries: LogEntryView[]; more: boolean };
      setEntries(current => [...current, ...page.entries]);
      setMore(page.more);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Older logs could not be loaded. Try again.");
    } finally { setLoading(false); }
  }

  const changed = (event: { currentTarget: HTMLSelectElement }) => event.currentTarget.form?.requestSubmit();
  return <div>
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <form method="get" action="/settings/diagnostics#logs" className="flex flex-1 flex-wrap items-center gap-2" aria-label="Filter logs">
        <input type="search" name="q" aria-label="Search logs" defaultValue={filter.q ?? ""} placeholder="Search" className={`${control} w-full sm:w-56`} />
        <select name="level" aria-label="Level" defaultValue={filter.level ?? ""} onChange={changed} className={`${control} w-auto`}><option value="">All levels</option>{LOG_LEVELS.map(level => <option key={level} value={level}>{LEVEL_LABELS[level]}</option>)}</select>
        <select name="area" aria-label="Area" defaultValue={filter.area ?? ""} onChange={changed} className={`${control} w-auto`}><option value="">All areas</option>{LOG_AREAS.map(area => <option key={area} value={area}>{LOG_AREA_LABELS[area]}</option>)}</select>
        <select name="window" aria-label="Time" defaultValue={filter.window} onChange={changed} className={`${control} w-auto`}>{Object.entries(WINDOW_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <button type="submit" className="sr-only">Show</button>
      </form>
      <Drawer trigger="Report a bug" triggerClassName={outlineButton} title="Report a bug" wide><BugReport filter={filter} /></Drawer>
      <Drawer trigger="Storage" triggerClassName={ghostButton} title="Log storage"><div className="grid grid-cols-1 gap-8">{retention}<DeleteLogs /></div></Drawer>
    </div>
    {entries.length === 0 ? <Empty>Nothing matches</Empty> : <ol>{entries.map(entry => <LogRow key={entry.id} entry={entry} time={time.format(new Date(entry.created_at))} />)}</ol>}
    {problem && <p role="alert" className="mt-3 text-sm text-danger">{problem}</p>}
    {more && <button type="button" onClick={() => void loadOlder()} disabled={loading} className={`${outlineButton} mt-3`}>{loading ? "Loading…" : "Older"}</button>}
  </div>;
}
function LogRow({ entry, time }: { entry: LogEntryView; time: string }) {
  const [open, setOpen] = useState(false);
  const details = entry.details && typeof entry.details === "object" && !Array.isArray(entry.details) ? entry.details as Record<string, unknown> : null;
  const thinking = typeof details?.reasoning === "string" ? details.reasoning : null;
  const reply = typeof details?.text === "string" ? details.text : null;
  const rest = details ? Object.fromEntries(Object.entries(details).filter(([key]) => !(key === "reasoning" && thinking) && !(key === "text" && reply))) : entry.details;
  return <li>
    <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)} className="-mx-2.5 flex w-[calc(100%+1.25rem)] items-start gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-muted/70">
      <span role="img" aria-label={LEVEL_LABELS[entry.level]} title={LEVEL_LABELS[entry.level]} className={`mt-1.5 size-2 shrink-0 rounded-full ${LEVEL_DOT[entry.level]}`} />
      <span className="min-w-0 flex-1 break-words">{entry.message}{entry.audio_path ? " · audio" : ""}<span className="ml-2 text-xs text-muted-foreground max-sm:block max-sm:ml-0">{LOG_AREA_LABELS[entry.area]}</span></span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{time}</span>
    </button>
    {open && <div className="grid grid-cols-1 gap-3 pb-4 pl-5 pt-1 text-sm">
      {entry.audio_path && <audio controls preload="none" src={`/api/logs/audio/${entry.id}`} className="w-full max-w-md">Your browser cannot play this recording.</audio>}
      {thinking && <Block title="Thinking"><p className="whitespace-pre-wrap break-words text-muted-foreground">{thinking}</p></Block>}
      {reply && <Block title="Reply"><p className="whitespace-pre-wrap break-words">{reply}</p></Block>}
      <Links entry={entry} />
      {rest !== null && rest !== undefined && Object.keys(rest).length > 0 && <pre aria-label="Details" tabIndex={0} className="max-h-96 overflow-auto rounded-lg bg-muted/60 p-3 font-code text-xs">{JSON.stringify(rest, null, 2)}</pre>}
    </div>}
  </li>;
}
const Block = ({ title, children }: { title: string; children: ReactNode }) => <div><p className="mb-1 text-xs text-muted-foreground">{title}</p>{children}</div>;
function Links({ entry }: { entry: LogEntryView }) {
  const items = [
    entry.conversation_id && <Link key="c" href={`/ai?conversation=${entry.conversation_id}`} className="underline hover:text-foreground">Open conversation</Link>,
    entry.agent_run_id && <Link key="a" href="/ai/activity" className="underline hover:text-foreground">Agent run {entry.agent_run_id.slice(0, 8)}</Link>,
    entry.usage_id && <Link key="u" href="/settings/diagnostics#usage" className="underline hover:text-foreground">AI usage row <span className="font-mono">{entry.usage_id.slice(0, 8)}</span></Link>,
    entry.job_id && <span key="j">Job <span className="font-mono">{entry.job_id.slice(0, 8)}</span></span>,
  ].filter(Boolean);
  return items.length ? <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">{items}</p> : null;
}
type Report = { text: string; json: string; count: number; capped: boolean };
function BugReport({ filter }: { filter: LogFilter }) {
  const [report, setReport] = useState<Report | null>(null);
  const [status, setStatus] = useState<string | null>("Removing names, amounts and keys…");
  useEffect(() => {
    const stop = new AbortController();
    const load = async () => {
      const response = await fetch(`/api/logs/report?${query(filter)}`, { signal: stop.signal });
      if (!response.ok) throw new Error("The report could not be prepared");
      setReport(await response.json() as Report);
      setStatus(null);
    };
    load().catch((cause: unknown) => { if (!stop.signal.aborted) setStatus(cause instanceof Error ? cause.message : "The report could not be prepared"); });
    return () => stop.abort();
  }, [filter]);

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setStatus("Copied"); }
    catch { setStatus("Copying was blocked. Select the text or download it."); }
  }

  const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
  return <div className="grid grid-cols-1 gap-3">
    {report && <>
      <p className="text-sm text-muted-foreground">{report.count} entries, with amounts, account numbers, names, emails, keys, chat text and audio removed.{report.capped ? " Only the newest ones; filter the logs for older ones." : ""}</p>
      <textarea readOnly value={report.text} aria-label="Redacted bug report" className="h-96 w-full rounded-lg border border-input bg-background p-3 font-code text-xs" />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void copy(report.text)} className={primaryButton}><Copy className="size-4" aria-hidden="true" />Copy</button>
        <button type="button" onClick={() => save(`moneo-logs-${stamp}.txt`, report.text, "text/plain")} className={outlineButton}><Download className="size-4" aria-hidden="true" />.txt</button>
        <button type="button" onClick={() => save(`moneo-logs-${stamp}.json`, report.json, "application/json")} className={outlineButton}><Download className="size-4" aria-hidden="true" />.json</button>
      </div></>}
    {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
  </div>;
}
function DeleteLogs() {
  const [deleted, remove, deleting] = useActionState(deleteAllLogsSafely, {});
  return <form action={remove} className="grid grid-cols-1 gap-3">
    <label className={fieldLabel}>Type DELETE to remove every log and recording<input name="confirmation" autoComplete="off" className={control} /></label>
    <button disabled={deleting} className={`${outlineButton} justify-self-start border-danger/40 text-danger`}>Delete all logs</button>
    {deleted.error && <p role="alert" className="text-sm text-danger">{deleted.error}</p>}
  </form>;
}

export function LogRetentionSetting({ value }: { value: LogRetention }) {
  const [chosen, setChosen] = useState(value);
  const [state, submit, pending] = useActionState(setLogRetentionSafely, {});
  return <form>
    <label className={fieldLabel}>Keep logs for
      <select name="log_retention" value={chosen} disabled={pending} className={control} onChange={event => {
        const next = event.target.value as LogRetention, form = new FormData();
        setChosen(next);
        form.set("log_retention", next);
        startTransition(() => submit(form));
      }}>{LOG_RETENTIONS.map(option => <option key={option} value={option}>{LOG_RETENTION_LABELS[option]}</option>)}</select></label>
    {state.error && <p role="alert" className="mt-2 text-sm text-danger">{state.error}</p>}
  </form>;
}
