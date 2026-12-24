"use client";

import { useMemo, useState, type KeyboardEvent } from "react";
import { niceTicks } from "@/lib/chart-scale";
import { displayFormat } from "@/lib/display-format";
import { formatWholeMoney } from "@/lib/finance/format";
import { cn } from "@/lib/utils";

const HEIGHT = 240;

export type ForecastChartDay = { date: string; expected: string; low: string; high: string };
type Movement = { date: string; name: string; minor: string };

export function ForecastChart({ days, movements, lowest, currency, locale, compare }: {
  days: ForecastChartDay[]; movements: Movement[]; lowest?: string; currency: string; locale: string; compare?: { name: string; values: string[] };
}) {
  const [active, setActive] = useState<number | null>(null);
  const { money, longDate, dayMonth } = useMemo(() => displayFormat(locale), [locale]);
  const values = days.flatMap(day => [Number(day.low), Number(day.high)]).concat((compare?.values ?? []).map(Number));
  const least = Math.min(...values), most = Math.max(...values), pad = (most - least) * 0.12 || Math.abs(most) * 0.1 || 1, low = least - pad, high = most + pad;
  const last = Math.max(1, days.length - 1), x = (index: number) => (index / last) * 100, y = (minor: number) => HEIGHT - ((minor - low) / (high - low)) * HEIGHT;
  const line = (minors: string[]) => minors.map((minor, index) => `${x(index).toFixed(3)},${y(Number(minor)).toFixed(2)}`);
  const pick = (clientX: number, box: DOMRect) => setActive(Math.max(0, Math.min(days.length - 1, Math.round(((clientX - box.left) / box.width) * last))));
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    setActive(current => Math.max(0, Math.min(days.length - 1, (current ?? 0) + step)));
  };
  const day = active === null ? null : days[active] ?? null, due = day ? movements.filter(item => item.date === day.date) : [];
  const index = new Map(days.map((item, at) => [item.date, at])), lowestAt = lowest === undefined ? undefined : index.get(lowest);
  const every = Math.max(1, Math.ceil(days.length / 6));
  return <div>
    <div role="status" className="mb-3 flex min-h-5 flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
      {day ? <><span className="text-muted-foreground">{longDate(day.date)}</span><span className="font-medium">{money(day.expected, currency)}</span>
        {day.low !== day.high && <span className="text-muted-foreground">{money(day.low, currency)} to {money(day.high, currency)}</span>}
        {compare && active !== null && <span className="text-muted-foreground">{compare.name} {money(compare.values[active] ?? "0", currency)}</span>}
        {due.map((item, at) => <span key={at} className={BigInt(item.minor) > 0n ? "text-success" : "text-muted-foreground"}>{item.name} {money(item.minor, currency)}</span>)}</>
        : compare && <><span className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-4 rounded-full bg-foreground" />With this change</span><span className="flex items-center gap-2 text-muted-foreground"><span aria-hidden="true" className="h-0.5 w-4 rounded-full bg-subtle/60" />{compare.name}</span></>}
    </div>
    <div className="relative" onPointerLeave={() => setActive(null)}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0" style={{ height: HEIGHT }}>{niceTicks(low, high).map(tick => <div key={tick} className={cn("absolute inset-x-0 border-t", tick === 0 ? "border-subtle" : "border-border/70")} style={{ top: y(tick) }}><span className="absolute -top-[18px] right-0 z-10 text-[11px] text-subtle">{formatWholeMoney(BigInt(Math.round(tick)), currency, locale)}</span></div>)}</div>
      <svg role="img" aria-label="Expected cash by day. Use the arrow keys to read each day." tabIndex={0} viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" style={{ height: HEIGHT }} onKeyDown={onKeyDown} onBlur={() => setActive(null)}
        onPointerMove={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} onPointerDown={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} className="relative block w-full cursor-crosshair touch-pan-y overflow-visible rounded-md">
        <polygon points={[...line(days.map(item => item.high)), ...line(days.map(item => item.low)).reverse()].join(" ")} className="fill-muted" />
        {compare && <polyline points={line(compare.values).join(" ")} fill="none" className="stroke-subtle/60" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
        <polyline data-part="chart-line" points={line(days.map(item => item.expected)).join(" ")} fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0" style={{ height: HEIGHT }}>
        {lowestAt !== undefined && <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-background bg-foreground" style={{ left: `${x(lowestAt)}%`, top: y(Number(days[lowestAt]!.low)) }} />}
        {active !== null && day && <><span className="absolute inset-y-0 w-px bg-foreground/25" style={{ left: `${x(active)}%` }} /><span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-background bg-foreground" style={{ left: `${x(active)}%`, top: y(Number(day.expected)) }} /></>}
      </div>
      <div aria-hidden="true" className="relative mt-2.5 h-9 text-[11.5px] text-subtle">
        {movements.map((item, at) => { const position = index.get(item.date); return position !== undefined && <span key={at} className={cn("absolute top-0 size-1.5 -translate-x-1/2 rounded-full", BigInt(item.minor) > 0n ? "bg-success" : "bg-foreground/45", day?.date === item.date && "scale-150 bg-foreground")} style={{ left: `${x(position)}%` }} />; })}
        {days.map((item, at) => at % every === 0 && x(at) < 95 && <span key={item.date} className={cn("absolute top-3.5 whitespace-nowrap", at > 0 && "-translate-x-1/2")} style={{ left: `${x(at)}%` }}>{dayMonth(item.date)}</span>)}
      </div>
    </div>
  </div>;
}
