"use client";

import { useState, useEffect } from "react";
import { TONE, DeltaText } from "@/components/ui/page";
import { NetWorthChart } from "./forecast-chart";
import { segment, segmentedGroup } from "./form-styles";
import type { PositionChartView } from "@/lib/scalable/portfolio";
import type { ValueHistoryView } from "@/lib/scalable/sync";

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
