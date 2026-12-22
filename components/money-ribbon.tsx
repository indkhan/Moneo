"use client";

import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { displayFormat } from "@/lib/display-format";
import { formatWholeMoney } from "@/lib/finance/format";
import { minorDigits } from "@/lib/finance/fx";
import type { Ribbon, RibbonDay } from "@/lib/finance/ribbon";

type Key = "cash" | "worth" | "free";
const NAMES: Record<Key, string> = { cash: "Cash", worth: "Net worth", free: "Free to spend" };
const RANGES = [["1M", 31], ["3M", 92], ["6M", 183], ["1Y", 366]] as const;
const HEIGHT = 200, DAY = 86400000;
const time = (date: string) => Date.parse(`${date}T00:00:00Z`);

function niceTicks(low: number, high: number) {
  const span = high - low || Math.abs(high) || 1, raw = span / 3, power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find(factor => factor * power >= raw) ?? 10) * power;
  const ticks: number[] = [];
  for (let tick = Math.ceil(low / step) * step; tick <= high; tick += step) ticks.push(tick);
  return ticks;
}

function monthMarks(from: number, to: number) {
  const marks: string[] = [];
  const cursor = new Date(from);
  cursor.setUTCDate(1);
  while (cursor.getTime() <= to) {
    if (cursor.getTime() >= from) marks.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return marks;
}

function Money({ value, digits, className }: { value: string; digits: number; className?: string }) {
  const match = digits > 0 ? value.match(new RegExp(`^(.*\\d)([.,]\\d{${digits}})(\\D*)$`)) : null;
  return <span className={className}>{match ? <>{match[1]}<span className="text-[0.62em] font-medium tracking-normal opacity-60">{match[2]}</span>{match[3]}</> : value}</span>;
}

export function MoneyRibbon({ ribbon, locale }: { ribbon: Ribbon; locale: string }) {
  const { today, currency, events } = ribbon;
  const keys = (["cash", "worth", "free"] as const).filter(key => ribbon[key]);
  const [picked, setPicked] = useState<Key>("cash");
  const key = keys.includes(picked) ? picked : keys[0];
  const [range, setRange] = useState<number>(92);
  const [active, setActive] = useState<number | null>(null);
  const fade = useId();
  const { money, longDate, dayMonth, shortMonth } = useMemo(() => displayFormat(locale), [locale]);
  const series = key ? ribbon[key] : null;

  const chart = useMemo(() => {
    if (!series) return null;
    const from = time(today) - range * DAY;
    const past = series.past.filter(day => time(day.date) >= from), future = series.future;
    const days: (RibbonDay & { ahead: boolean })[] = [...past.map(day => ({ ...day, ahead: false })), ...future.filter(day => day.date > today || !past.length).map(day => ({ ...day, ahead: day.date > today }))];
    if (days.length < 2) return null;
    const start = time(days[0]!.date), end = time(days.at(-1)!.date);
    const values = days.flatMap(day => [day.minor, day.low, day.high].flatMap(value => value === undefined ? [] : [Number(value)]));
    const least = Math.min(...values), most = Math.max(...values), pad = (most - least) * 0.12 || Math.abs(most) * 0.1 || 1;
    const low = least - pad, high = most + pad;
    const x = (date: string) => ((time(date) - start) / (end - start)) * 100;
    const y = (minor: number) => HEIGHT - ((minor - low) / (high - low)) * HEIGHT;
    const line = (list: RibbonDay[], pick: (day: RibbonDay) => string = day => day.minor) => list.map(day => `${x(day.date).toFixed(3)},${y(Number(pick(day))).toFixed(2)}`).join(" ");
    return { days, past, future, x, y, line, low, high, start, end, ticks: niceTicks(low, high), months: monthMarks(start, end) };
  }, [series, range, today]);

  if (!key || !series) return null;
  const digits = minorDigits(currency);
  const day = active === null || !chart ? null : chart.days[active] ?? null;
  const dayEvents = day ? events.filter(event => event.date === day.date) : [];
  const pick = (clientX: number, rect: DOMRect) => {
    if (!chart) return;
    const at = chart.start + ((clientX - rect.left) / rect.width) * (chart.end - chart.start);
    setActive(chart.days.reduce((best, item, index) => Math.abs(time(item.date) - at) < Math.abs(time(chart.days[best]!.date) - at) ? index : best, 0));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step || !chart) return;
    event.preventDefault();
    const now = chart.days.findIndex(item => item.date === today);
    setActive(current => Math.max(0, Math.min(chart.days.length - 1, (current ?? now) + step)));
  };
  const change = (minor: string | null) => minor === null || minor === "0" ? null : `${BigInt(minor) > 0n ? "+" : ""}${money(minor, currency)} this month`;
  const under = (item: Key) => {
    if (item === key && day) return [dayMonth(day.date), ...dayEvents.map(event => `${event.name} ${money(event.minor, currency)}`)].join(" · ");
    if (item === "free") return "next 30 days";
    return change(ribbon[item]?.monthChangeMinor ?? null);
  };
  const lowest = key === "free" && ribbon.free ? ribbon.free : null;

  return <section aria-label="Your money over time">
    <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
      <div role="tablist" aria-label="Figure" className="flex min-w-0 flex-wrap gap-x-10 gap-y-4">
        {keys.map(item => {
          const on = item === key, value = money(on && day ? day.minor : ribbon[item]!.nowMinor, currency);
          return <button key={item} type="button" role="tab" aria-selected={on} onClick={() => { setPicked(item); setActive(null); }} className={cn("group/figure min-w-0 text-left transition-colors", on || item === "free" ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
            <span className={cn("block text-[13px] font-medium", !on && "text-muted-foreground")}>{NAMES[item]}</span>
            <span className="mt-1.5 block"><Money value={value} digits={digits} className={cn("display-figure text-[30px] sm:text-[36px]", item === "free" && "highlighter")} /></span>
            <span className="mt-1.5 block min-h-5 max-w-72 truncate text-[13px] text-muted-foreground">{under(item)}</span>
          </button>;
        })}
      </div>
      {key !== "free" && <div role="group" aria-label="Period" className="flex gap-0.5 max-sm:order-last">
        {RANGES.map(([label, days]) => <button key={label} type="button" aria-pressed={range === days} onClick={() => { setRange(days); setActive(null); }}
          className={cn("h-7 rounded-md px-2 text-[12.5px] font-medium transition-colors", range === days ? "bg-muted text-foreground" : "text-subtle hover:text-foreground")}>{label}</button>)}
      </div>}
    </div>
    {chart && <div className="relative mt-5" onPointerLeave={() => setActive(null)}>
      <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height: HEIGHT }} aria-hidden="true">
        {chart.ticks.map(tick => <div key={tick} className="absolute inset-x-0 border-t border-border/70" style={{ top: chart.y(tick) }}><span className="absolute right-0 -top-[18px] text-[11px] text-subtle">{formatWholeMoney(BigInt(Math.round(tick)), currency, locale)}</span></div>)}
      </div>
      <svg role="img" aria-label={`${NAMES[key]} by day. Use the arrow keys to read each day.`} tabIndex={0} viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" style={{ height: HEIGHT }}
        onKeyDown={onKeyDown} onBlur={() => setActive(null)} onPointerMove={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} onPointerDown={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())}
        className="relative block w-full cursor-crosshair touch-pan-y overflow-visible rounded-md">
        <defs><linearGradient id={fade} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="currentColor" stopOpacity={0.09} /><stop offset="100%" stopColor="currentColor" stopOpacity={0} /></linearGradient></defs>
        {chart.past.length > 1 && <polygon points={`${chart.x(chart.past[0]!.date)},${HEIGHT} ${chart.line(chart.past)} ${chart.x(chart.past.at(-1)!.date)},${HEIGHT}`} fill={`url(#${fade})`} />}
        {chart.future.length > 1 && chart.future[1]?.low !== undefined && <polygon points={`${chart.line(chart.future, item => item.high ?? item.minor)} ${chart.line([...chart.future].reverse(), item => item.low ?? item.minor)}`} className="fill-muted" />}
        {chart.past.length > 1 && <polyline points={chart.line(chart.past)} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        {chart.future.length > 1 && <polyline points={chart.line(chart.future)} fill="none" stroke="currentColor" strokeWidth={2} strokeDasharray="1 5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0" style={{ height: HEIGHT }}>
        {chart.future.length > 1 && <span className="absolute inset-y-0 w-[3px] -translate-x-1/2 rounded-full bg-lime" style={{ left: `${chart.x(today)}%` }} />}
        {lowest && <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-background bg-foreground" style={{ left: `${chart.x(lowest.limitingDate)}%`, top: chart.y(Number(lowest.nowMinor)) }} />}
        {day && <><span className="absolute inset-y-0 w-px bg-foreground/25" style={{ left: `${chart.x(day.date)}%` }} />
          <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-background bg-foreground" style={{ left: `${chart.x(day.date)}%`, top: chart.y(Number(day.minor)) }} /></>}
      </div>
      <div aria-hidden="true" className="relative mt-2.5 h-9 text-[11.5px] text-subtle">
        {key !== "worth" && events.filter(event => time(event.date) <= chart.end).map((event, index) => <span key={`${event.date}:${index}`} className={cn("absolute top-0 size-1.5 -translate-x-1/2 rounded-full transition-transform", BigInt(event.minor) > 0n ? "bg-success" : "bg-foreground/45", day?.date === event.date && "scale-150 bg-foreground")} style={{ left: `${chart.x(event.date)}%` }} />)}
        {chart.months.map(mark => chart.x(mark) < 95 && <span key={mark} className="absolute top-3.5" style={{ left: `${chart.x(mark)}%` }}>{shortMonth(mark)}</span>)}
      </div>
    </div>}
    <p role="status" className="sr-only">{day ? `${longDate(day.date)}: ${money(day.minor, currency)}` : ""}</p>
  </section>;
}
