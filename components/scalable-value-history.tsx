"use client";
import { useState } from "react";
import { DeltaText, TONE } from "@/components/delta-text";
import { NetWorthChart } from "@/components/net-worth-chart";
import { segment, segmentedGroup } from "@/components/segmented";
import type { ValueHistoryView } from "@/lib/scalable/value-history";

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
