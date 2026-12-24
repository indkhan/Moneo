"use client";

import { useMemo, useState, type KeyboardEvent } from "react";
import { hue } from "@/components/ui/category";
import { niceTicks } from "@/lib/chart-scale";
import { displayFormat } from "@/lib/display-format";
import { formatWholeMoney } from "@/lib/finance/format";
import { worthOf, type WorthDay } from "@/lib/finance/worth-history";
import { cn } from "@/lib/utils";
import { dayTime } from "@/lib/finance/calendar";

type Part = "cash" | "invested" | "people" | "things" | "debts";
const HEIGHT = 260, DAY = 86400000;
const RANGES = [["1M", 31], ["3M", 92], ["1Y", 366], ["All", Infinity]] as const;
const HUES: Record<Part, string> = { cash: "phone", invested: "invest", people: "loan", things: "coffee", debts: "health" };
const NAMES: Record<Part, string> = { cash: "Cash", invested: "Investments", people: "People", things: "Things", debts: "Debts" };
const PARTS = ["cash", "invested", "people", "things", "debts"] as const;

export function WorthChart({ days, currency, locale, moves }: { days: WorthDay[]; currency: string; locale: string; moves: { label: string; minor: string }[] }) {
  const [range, setRange] = useState<number>(366), [active, setActive] = useState<number | null>(null);
  const { money, longDate, dayMonth, monthYear } = useMemo(() => displayFormat(locale), [locale]);
  const parts = PARTS.filter(part => days.some(day => day[part] !== "0"));
  const today = days.at(-1);

  const chart = useMemo(() => {
    const last = days.at(-1), from = last ? dayTime(last.date) - range * DAY : 0, shown = days.filter(day => dayTime(day.date) >= from);
    const first = shown[0];
    if (!first || !last || shown.length < 2) return null;
    const start = dayTime(first.date), end = dayTime(last.date), used = PARTS.filter(part => shown.some(day => day[part] !== "0"));
    const bands = used.map(part => ({ part, edges: shown.map(day => {
      const value = Number(day[part]), sign = Math.sign(value);
      const under = used.slice(0, used.indexOf(part)).reduce((sum, other) => { const minor = Number(day[other]); return Math.sign(minor) === sign ? sum + minor : sum; }, 0);
      return [under, under + value] as const;
    }) }));
    const values = bands.flatMap(band => band.edges.flat()), low = Math.min(0, ...values) * 1.08, high = Math.max(1, ...values) * 1.1;
    const x = (date: string) => ((dayTime(date) - start) / (end - start)) * 100, y = (minor: number) => HEIGHT - ((minor - low) / (high - low)) * HEIGHT;
    const at = (index: number, minor: number) => `${x(shown[index]?.date ?? first.date).toFixed(3)},${y(minor).toFixed(2)}`;
    return { shown, start, end, x, y, ticks: niceTicks(low, high), line: shown.map((day, index) => at(index, Number(worthOf(day)))).join(" "),
      areas: bands.map(({ part, edges }) => ({ part, points: [...edges.map(([, top], index) => at(index, top)), ...edges.map(([base], index) => at(index, base)).reverse()].join(" ") })) };
  }, [days, range]);

  if (!today) return null;
  const day = active === null || !chart ? null : chart.shown[active] ?? null, shown = day ?? today, since = day ? worthOf(today) - worthOf(day) : 0n;
  const signed = (minor: bigint) => `${minor > 0n ? "+" : ""}${money(minor, currency)}`;
  const pick = (clientX: number, box: DOMRect) => {
    if (!chart) return;
    const at = chart.start + ((clientX - box.left) / box.width) * (chart.end - chart.start);
    setActive(chart.shown.reduce((best, item, index) => Math.abs(dayTime(item.date) - at) < Math.abs(dayTime(chart.shown[best]?.date ?? item.date) - at) ? index : best, 0));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step || !chart) return;
    event.preventDefault();
    setActive(current => Math.max(0, Math.min(chart.shown.length - 1, (current ?? chart.shown.length - 1) + step)));
  };
  const long = !!chart && chart.end - chart.start > 200 * DAY;
  const marks = chart ? [0, 0.25, 0.5, 0.75].map(share => new Date(chart.start + share * (chart.end - chart.start)).toISOString().slice(0, 10)) : [];

  return <section aria-label="Net worth">
    <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-5">
      <div role="status" className="min-w-0">
        <p className="text-[13px] font-medium text-muted-foreground">{day ? longDate(day.date) : "Net worth"}</p>
        <p className="mt-2"><span className={cn("display-figure text-[40px] sm:text-[52px]", !day && "highlighter")}>{money(worthOf(shown), currency)}</span></p>
        <p className="mt-3 flex min-h-5 flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground">{day
          ? <><span><b className={cn("font-medium", since > 0n ? "text-success" : since < 0n ? "text-danger" : "text-foreground")}>{signed(since)}</b> since</span>{day.uncertain && <span className="text-warning">{day.uncertain}</span>}</>
          : moves.map(move => <span key={move.label}><b className={cn("font-medium", BigInt(move.minor) > 0n ? "text-success" : "text-foreground")}>{signed(BigInt(move.minor))}</b> {move.label}</span>)}</p>
      </div>
      <div role="group" aria-label="Period" className="flex gap-0.5">{RANGES.map(([label, length]) => <button key={label} type="button" aria-pressed={range === length} onClick={() => { setRange(length); setActive(null); }}
        className={cn("h-7 rounded-md px-2 text-[12.5px] font-medium transition-colors", range === length ? "bg-muted text-foreground" : "text-subtle hover:text-foreground")}>{label}</button>)}</div>
    </div>
    <dl className="mt-7 grid grid-cols-2 gap-x-9 gap-y-4 sm:flex sm:flex-wrap">{parts.map(part => <div key={part}><dt className="flex items-center gap-1.5 text-[13px] text-muted-foreground"><span aria-hidden="true" style={hue(HUES[part])} className="hue-fill size-2 rounded-full" />{NAMES[part]}</dt>
      <dd className="mt-0.5 text-[17px] font-medium tracking-[-0.015em]">{money(shown[part], currency)}</dd></div>)}</dl>
    {chart && <div className="relative mt-6" onPointerLeave={() => setActive(null)}>
      <svg role="img" aria-label="Net worth over time. Use the arrow keys to read each day." tabIndex={0} viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" style={{ height: HEIGHT }} onKeyDown={onKeyDown} onBlur={() => setActive(null)}
        onPointerMove={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} onPointerDown={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} className="relative block w-full cursor-crosshair touch-pan-y overflow-visible rounded-md">
        {chart.areas.map(({ part, points }) => <polygon key={part} points={points} style={hue(HUES[part])} className="hue-area" />)}
        <polyline points={chart.line} fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0" style={{ height: HEIGHT }}>
        {chart.ticks.map(tick => <div key={tick} className={cn("absolute inset-x-0 border-t", tick === 0 ? "border-foreground/40" : "border-foreground/10")} style={{ top: chart.y(tick) }}>{tick !== 0 && <span className="absolute right-0 top-1 text-[11px] text-subtle">{formatWholeMoney(BigInt(Math.round(tick)), currency, locale)}</span>}</div>)}
        {day && <><span className="absolute inset-y-0 w-px bg-foreground/40" style={{ left: `${chart.x(day.date)}%` }} /><span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-background bg-foreground" style={{ left: `${chart.x(day.date)}%`, top: chart.y(Number(worthOf(day))) }} /></>}
      </div>
      <div aria-hidden="true" className="mt-2.5 flex justify-between text-[11.5px] text-subtle">{marks.map(date => <span key={date}>{long ? monthYear(date) : dayMonth(date)}</span>)}<span>Today</span></div>
    </div>}
  </section>;
}
