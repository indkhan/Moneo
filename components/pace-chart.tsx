"use client";

import { useState, type KeyboardEvent } from "react";
import { niceTicks } from "@/lib/chart-scale";
import { formatMoney, formatWholeMoney } from "@/lib/finance/format";

const HEIGHT = 180;

export function PaceChart({ now, before, nowName, beforeName, currency, locale }: { now: string[]; before: string[]; nowName: string; beforeName: string; currency: string; locale: string }) {
  const [active, setActive] = useState<number | null>(null);
  const days = Math.max(now.length, before.length, 28);
  const high = Math.max(1, ...[...now, ...before].map(Number)) * 1.08, low = Math.min(0, ...[...now, ...before].map(Number));
  const x = (index: number) => (index / (days - 1)) * 100, y = (minor: number) => HEIGHT - ((minor - low) / (high - low)) * HEIGHT;
  const line = (values: string[]) => values.map((minor, index) => `${x(index).toFixed(3)},${y(Number(minor)).toFixed(2)}`).join(" ");
  const last = now.length - 1, tip = active ?? last, money = (minor: string | undefined) => minor === undefined ? "–" : formatMoney(minor, currency, locale);
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    setActive(current => Math.max(0, Math.min(days - 1, (current ?? last) + step)));
  };
  const pick = (clientX: number, box: DOMRect) => setActive(Math.max(0, Math.min(days - 1, Math.round(((clientX - box.left) / box.width) * (days - 1)))));
  return <div>
    <div className="mb-3 flex min-h-5 flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
      {active !== null && <span className="w-12 text-muted-foreground">Day {active + 1}</span>}
      <span className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-4 rounded-full bg-foreground" />{nowName}{active !== null && <span className="font-medium">{money(now[active])}</span>}</span>
      <span className="flex items-center gap-2 text-muted-foreground"><span aria-hidden="true" className="h-0.5 w-4 rounded-full bg-subtle/60" />{beforeName}{active !== null && <span>{money(before[active])}</span>}</span></div>
    <div className="relative" onPointerLeave={() => setActive(null)}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0" style={{ height: HEIGHT }}>{(high > 2 ? niceTicks(low, high) : []).filter(tick => tick > 0).map(tick => <div key={tick} className="absolute inset-x-0 border-t border-border/70" style={{ top: y(tick) }}><span className="absolute -top-[18px] right-0 z-10 text-[11px] text-subtle">{formatWholeMoney(BigInt(Math.round(tick)), currency, locale)}</span></div>)}</div>
      <svg role="img" aria-label={`Spending by day: ${nowName} and ${beforeName}. Use the arrow keys to read each day.`} tabIndex={0} viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" style={{ height: HEIGHT }} onKeyDown={onKeyDown} onBlur={() => setActive(null)}
        onPointerMove={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} className="relative block w-full cursor-crosshair touch-pan-y overflow-visible rounded-md">
        <line x1="0" x2="100" y1={y(0)} y2={y(0)} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <polyline points={line(before)} fill="none" className="stroke-subtle/60" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {now.length > 1 && <polyline data-part="chart-line" points={line(now)} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0" style={{ height: HEIGHT }}>
        {active !== null && <span className="absolute inset-y-0 w-px bg-foreground/25" style={{ left: `${x(active)}%` }} />}
        {now[tip] !== undefined && <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-background bg-foreground" style={{ left: `${x(tip)}%`, top: y(Number(now[tip])) }} />}</div>
      <div aria-hidden="true" className="relative mt-2 h-4 text-[11.5px] text-subtle">{[1, 8, 15, 22, 29].filter(day => day <= days).map(day => <span key={day} className={day === 1 ? "absolute" : "absolute -translate-x-1/2 whitespace-nowrap"} style={{ left: `${x(day - 1)}%` }}>{day}</span>)}</div>
    </div>
  </div>;
}
