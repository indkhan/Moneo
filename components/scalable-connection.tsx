"use client";

import { Ellipsis, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { outlineButton, primaryButton, iconButton, TONE, segment, segmentedGroup, DeltaText } from "@/components/ui/page";
import { ConfirmButton, Drawer } from "@/components/ui/drawer";
import { displayFormat } from "@/lib/display-format";
import { syncProblems, cn } from "@/lib/utils";
import { NetWorthChart } from "./forecast-chart";
import type { PositionChartView } from "@/lib/scalable/portfolio";
import type { ValueHistoryView } from "@/lib/scalable/sync";

type Connection = { id: string; status: "active" | "expired" | "error"; last_synced_at: string | null; last_error: string | null; created_at: string };
type Data = { configured: boolean; connection: Connection | null; at: string };
const RESULTS: Record<string, string> = {
  connected: "Connected.",
  error: "Scalable didn’t connect. Try again.",
  invalid: "That sign-in expired. Try again.",
};
async function fetchStatus(): Promise<Data> {
  const response = await fetch("/api/scalable/connections", { cache: "no-store" });
  if (!response.ok) throw new Error("Scalable status is unavailable");
  return { ...await response.json(), at: new Date().toISOString() };
}
async function openScalableLogin() {
  const response = await fetch("/api/scalable/connect", { method: "POST" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.url) throw new Error(body.error ?? "The Scalable login could not be opened");
  window.location.assign(body.url);
}
export function ConnectScalable() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return <div className="space-y-3 text-sm">
    <p>In Scalable on the web, turn on <b className="font-medium">Profile → Security → Agentic Investing</b>. Read-only is enough.</p>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <button type="button" className={primaryButton} disabled={busy} onClick={() => { setBusy(true); setError(null); openScalableLogin().catch(failure => { setBusy(false); setError(failure instanceof Error ? failure.message : "The Scalable login could not be opened"); }); }}>
      {busy ? "Opening Scalable…" : "Sign in to Scalable"}</button>
  </div>;
}
const nextSync = (lastSynced: string | null) => lastSynced && new Date(lastSynced).toDateString() === new Date().toDateString() ? "Tomorrow" : "Within the hour";
export function ScalableCard({ children, setting, locale, timeZone }: { children: ReactNode; setting: ReactNode; locale: string; timeZone: string }) {
  const router = useRouter(), { ago, dateTime } = displayFormat(locale, timeZone);
  const [data, setData] = useState<Data | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => fetchStatus().then(setData, () => setError("Scalable could not be loaded.")), []);
  useEffect(() => {
    let live = true;
    fetchStatus().then(loaded => {
      if (!live) return;
      setData(loaded);
      const result = new URLSearchParams(window.location.search).get("scalable");
      if (result && RESULTS[result]) setMessage(RESULTS[result]);
    }, () => { if (live) setError("Scalable could not be loaded."); });
    return () => { live = false; };
  }, []);

  async function act(run: () => Promise<Response>, done?: string) {
    setBusy(true); setError(null); setMessage(null);
    try {
      const response = await run();
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Something went wrong");
      if (done) setMessage(done);
      await load();
      router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Something went wrong"); }
    setBusy(false);
  }
  const connection = data?.connection, ok = connection?.status === "active";
  const problem = connection ? syncProblems([{ name: "Scalable", status: connection.status, last_error: connection.last_error }])[0] : undefined;
  const signIn = <button type="button" disabled={busy || !data?.configured} className={ok ? outlineButton : primaryButton}
    onClick={() => { setBusy(true); setError(null); openScalableLogin().catch(failure => { setBusy(false); setError(failure instanceof Error ? failure.message : "Scalable could not be opened"); }); }}>Sign in again</button>;

  return <section id="scalable" aria-label="Scalable Capital" className="scroll-mt-6">
    <div className="mb-1 flex min-h-9 items-center gap-3"><h2 className="truncate text-[15px] font-semibold tracking-[-0.015em]">Scalable Capital</h2>
      <p role={error ? "alert" : "status"} className={cn("min-w-0 flex-1 truncate text-[13px]", error ? "text-danger" : problem ? "text-warning" : "text-muted-foreground")}>
        {error ?? message ?? (connection && data ? busy ? "Syncing…" : !ok ? "Signed out" : problem ? "Sync failed" : connection.last_synced_at ? `Synced ${ago(connection.last_synced_at, data.at)}` : "Not synced yet" : "")}</p>
      {connection && data && <>{!ok && signIn}
        <button type="button" aria-label="Sync Scalable now" title="Sync now" disabled={busy || !data.configured || !ok} onClick={() => void act(() => fetch(`/api/scalable/connections/${connection.id}/sync`, { method: "POST" }))} className={cn(iconButton, "disabled:opacity-40")}><RefreshCw className={cn("size-4", busy && "animate-spin")} aria-hidden="true" /></button>
        <Drawer title="Scalable Capital" trigger={<Ellipsis className="size-4.5" aria-hidden="true" />} triggerLabel="Scalable connection" triggerClassName={`${iconButton} -mr-2`}>
          <dl className="divide-y divide-border text-sm">{[["Last sync", connection.last_synced_at ? dateTime(connection.last_synced_at) : "Never"], ...(ok ? [["Next sync", nextSync(connection.last_synced_at)]] : [])].map(([label, value]) => <div key={label} className="flex justify-between gap-4 py-2.5"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}</dl>
          {connection.last_error && <p className="mt-4 break-words rounded-lg bg-muted px-3 py-2 text-[13px] text-muted-foreground">{connection.last_error}</p>}
          <div className="mt-5">{setting}</div>
          <div className="mt-6 grid justify-items-start gap-3">{signIn}<ConfirmButton label="Disconnect" confirm="Disconnect Scalable" note="Synced data stays." disabled={busy} onConfirm={() => void act(() => fetch(`/api/scalable/connections/${connection.id}`, { method: "DELETE" }), "Disconnected.")} /></div>
        </Drawer></>}</div>
    {problem && <p role="alert" className="pb-1 text-[13px] text-warning">{problem}</p>}
    {children}
  </section>;
}

const DEFAULT_PERIOD = "one_month";
export function ScalablePositionChart({ name, views }: { name: string; views: PositionChartView }) {
  const [key, setKey] = useState(() => views.find(view => view.key === DEFAULT_PERIOD)?.key ?? views[0]?.key);
  const view = views.find(entry => entry.key === key);
  if (!view) return <p className="text-sm text-muted-foreground">No prices yet.</p>;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p title={`As of ${view.asOf}`} className={`text-sm ${view.change ? TONE[view.change.direction] : ""}`}>{view.change?.text}</p>
      <div role="group" aria-label="Chart period" className={segmentedGroup}>{views.map(entry => <button key={entry.key} type="button" aria-pressed={entry.key === view.key} onClick={() => setKey(entry.key)} className={segment(entry.key === view.key)}>{entry.label}</button>)}</div>
    </div>
    <NetWorthChart label={`${name} price, ${view.label}`} points={view.points} markers={view.markers} />
    {view.markers.length > 0 && <ul aria-label="Your trades in this period" className="space-y-0.5 text-[13px] text-muted-foreground">{view.markers.map((marker, order) =>
      <li key={order} className="flex items-center gap-1.5"><span aria-hidden="true" className={`size-2 rounded-full ${marker.side === "BUY" ? "bg-success" : "bg-danger"}`} />{marker.label}</li>)}</ul>}
  </div>;
}

type News = { summary: string | null; detail: string | null };
type State = { status: "loading" } | { status: "ready"; news: News } | { status: "error"; message: string };
export function ScalablePositionNews({ isin }: { isin: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/scalable/news?isin=${encodeURIComponent(isin)}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const body = await response.json().catch(() => ({})) as Partial<News> & { error?: string };
        setState(response.ok ? { status: "ready", news: { summary: body.summary ?? null, detail: body.detail ?? null } } : { status: "error", message: body.error ?? "Scalable could not load the news." });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ status: "error", message: "You look to be offline." }); });
    return () => controller.abort();
  }, [isin, attempt]);
  return <section aria-labelledby="position-news" aria-busy={state.status === "loading"} className="space-y-2">
    <h3 id="position-news" className="text-[15px] font-semibold tracking-[-0.015em]">News</h3>
    {state.status === "loading" && <div role="status" className="space-y-2"><span className="sr-only">Loading news…</span><div className="h-3 w-full animate-pulse rounded bg-muted" /><div className="h-3 w-4/5 animate-pulse rounded bg-muted" /></div>}
    {state.status === "ready" && (state.news.summary || state.news.detail
      ? <div className="space-y-2 text-sm">{state.news.summary && <p className="font-medium">{state.news.summary}</p>}{state.news.detail && <p className="whitespace-pre-line text-muted-foreground">{state.news.detail}</p>}</div>
      : <p className="text-sm text-muted-foreground">Nothing right now.</p>)}
    {state.status === "error" && <div role="alert" className="space-y-1 text-sm"><p>{state.message}</p>
      <button type="button" onClick={() => { setState({ status: "loading" }); setAttempt(count => count + 1); }} className="font-medium underline underline-offset-2">Try again</button></div>}
  </section>;
}

export function ValueHistory({ view, label }: { view: ValueHistoryView; label: string }) {
  const [by, setBy] = useState<"days" | "months">("days");
  const rows = view[by], priced = rows.some(row => row.price !== null);
  if (!view.points.length) return <p className="text-sm text-muted-foreground">No values yet.</p>;
  return <div className="space-y-4">
    {view.points.length > 1 && <NetWorthChart label={label} points={view.points} byDate />}
    <div role="group" aria-label="Table rows" className={segmentedGroup}>{([["days", "Days"], ["months", "Months"]] as const).map(([key, text]) =>
      <button key={key} type="button" aria-pressed={by === key} onClick={() => setBy(key)} className={segment(by === key)}>{text}</button>)}</div>
    <div tabIndex={0} role="region" aria-label={`${label}, table`} className="max-h-96 overflow-auto">
      <table className="w-full text-[13px]">
        <thead className="sticky top-0 bg-background text-muted-foreground lg:bg-card"><tr className="border-b border-border">
          <th scope="col" className="py-2 text-left font-normal">Date</th>
          {priced && <th scope="col" className="py-2 text-right font-normal">Price</th>}
          <th scope="col" className="py-2 text-right font-normal">Value</th>
        </tr></thead>
        <tbody>{rows.map(row => <tr key={row.date} className="border-b border-border align-top last:border-0">
          <th scope="row" className="py-2 text-left font-normal">{row.label}{row.calculated && <span className="text-muted-foreground"> · calculated</span>}
            {row.trades ? <span className="block text-xs text-foreground">{row.trades}</span> : row.shares !== null && <span className="block text-xs text-muted-foreground">{row.shares} shares</span>}</th>
          {priced && <td className="whitespace-nowrap py-2 text-right">{row.price ?? "—"}{row.priceChange?.percent && <span className={`block text-xs ${TONE[row.priceChange.direction]}`}>{row.priceChange.percent}</span>}</td>}
          <td className="whitespace-nowrap py-2 pl-3 text-right">{row.value}<DeltaText delta={priced && row.change ? { ...row.change, percent: null } : row.change} /></td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}
