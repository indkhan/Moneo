import { DeltaText, TONE } from "@/components/delta-text";
import { ScalablePositionChart } from "@/components/scalable-position-chart";
import { ValueHistory } from "@/components/scalable-value-history";
import type { HoldingView } from "@/lib/scalable/holding-view";

const heading = "mb-3 text-[15px] font-semibold tracking-[-0.015em]";

export function ScalableHoldingDetail({ view }: { view: HoldingView }) {
  return <>
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
      {view.facts.map(fact => <div key={fact.label}><dt className="text-[13px] text-muted-foreground">{fact.label}</dt><dd className={`break-words ${fact.direction ? TONE[fact.direction] : ""}`}>{fact.value}</dd></div>)}
      {view.isin && <div><dt className="text-[13px] text-muted-foreground">ISIN</dt><dd>{view.isin}</dd></div>}
    </dl>
    <section><h3 className={heading}>Price</h3>
      <ScalablePositionChart name={view.name} views={view.prices} />
      {view.periods.length > 0 && <table className="mt-4 w-full text-[13px]"><caption className="sr-only">Price change of {view.name} by period</caption>
        <tbody>{view.periods.map(row => <tr key={row.label} className="border-b border-border align-top last:border-0">
          <th scope="row" title={`From ${row.from}`} className="py-2 text-left font-normal">{row.label}</th><td className="whitespace-nowrap py-2 text-right text-muted-foreground">{row.then} → {row.now}</td>
          <td className={`whitespace-nowrap py-2 pl-3 text-right ${TONE[row.change.direction]}`}>{row.change.percent ?? "—"}<DeltaText delta={{ ...row.change, percent: null }} /></td>
        </tr>)}</tbody></table>}
    </section>
    {view.trades.length > 0 && <section><h3 className={heading}>Your trades</h3>
      <ul aria-label={`Trades of ${view.name}`} className="max-h-72 divide-y divide-border overflow-auto text-sm">{view.trades.map((trade, order) => <li key={order} className="flex items-start justify-between gap-3 py-2">
        <span>{trade.side} {trade.quantity}<span className="block text-xs text-muted-foreground">{trade.when}</span></span>
        <span className="text-right" title="Without fees or taxes">{trade.amount ?? "—"}{trade.price && <span className="block text-xs text-muted-foreground">at {trade.price}</span>}</span></li>)}</ul></section>}
    <section><h3 className={heading}>Your holding</h3>
      {view.historyNote && <p className="mb-2 text-[13px] text-warning">{view.historyNote}</p>}
      <ValueHistory view={view.history} label={`${view.name} value by day`} /></section>
  </>;
}
