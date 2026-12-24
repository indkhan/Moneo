"use client";
import { useState } from "react";
import { TONE } from "@/components/delta-text";
import { NetWorthChart } from "@/components/net-worth-chart";
import { segment, segmentedGroup } from "@/components/segmented";
import type { PositionChartView } from "@/lib/scalable/chart-view";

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
