"use client";

import { useMemo, useState, type KeyboardEvent, useSyncExternalStore, useId } from "react";
import { niceTicks, cn } from "@/lib/utils";
import { displayFormat } from "@/lib/display-format";
import { formatWholeMoney, formatMoney } from "@/lib/finance/format";
import { subscribeTheme } from "@/lib/use-polling";
import Link from "next/link";
import { ChartTooltip } from "@/components/ui/page";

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

function token(name: string, fallback: string) {
  if (typeof document === "undefined") return fallback;
  const probe = document.createElement("span");
  probe.style.color = `var(${name})`;
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color || fallback;
}
export function useThemeColors() {
  const shown = useSyncExternalStore(subscribeTheme, () => `${document.documentElement.dataset.theme ?? "light"} ${document.documentElement.dataset.look ?? ""}`, () => "light");
  return useMemo(() => {
    const fallback = shown.startsWith("dark") ? { brand: "#c8f542", muted: "#a3a39e", border: "#212328", card: "#111214", input: "#3d8bff", output: "#ff6a2e", out: "#5b5d62", foreground: "#eeece6" } : { brand: "#4a6400", muted: "#5c5d58", border: "#e2e0d8", card: "#ffffff", input: "#2a78d6", output: "#eb6834", out: "#a9aaa3", foreground: "#141413" };
    return { brand: token("--color-brand", fallback.brand), muted: token("--color-muted-foreground", fallback.muted), border: token("--color-border", fallback.border), card: token("--color-card", fallback.card), input: token("--color-chart-input", fallback.input), output: token("--color-chart-output", fallback.output), out: token("--color-chart-out", fallback.out), foreground: token("--color-foreground", fallback.foreground) };
  }, [shown]);
}

export type MonthBar = { key: string; label: string; name: string; inMinor: string; outMinor: string; href: string; selected: boolean };
export function MonthBars({ months, totals, currency, locale, note }: { months: MonthBar[]; totals: { in: string; out: string; name: string }; currency: string; locale: string; note?: string }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const most = Math.max(1, ...months.flatMap(month => [Number(month.inMinor), Number(month.outMinor)]));
  const month = months.find(item => item.key === hovered), any = months.some(item => item.selected);
  const shown = month ? { in: month.inMinor, out: month.outMinor, name: month.name } : totals;
  const out = (minor: string) => minor.startsWith("-") ? `+${formatMoney(minor.slice(1), currency, locale)}` : `−${formatMoney(minor, currency, locale)}`;
  const height = (minor: string) => minor === "0" || minor.startsWith("-") ? 0 : Math.max(2, (Number(minor) / most) * 52);
  return <section aria-label="Money in and out" className="@container">
    <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4"><div><p className="text-[13px] text-muted-foreground">{shown.name}</p>
      <dl className="mt-1.5 flex gap-8"><div><dt className="sr-only">Out</dt><dd className="display-figure text-2xl">{out(shown.out)}</dd></div>
        <div><dt className="sr-only">In</dt><dd className="display-figure text-2xl text-success">+{formatMoney(shown.in, currency, locale)}</dd></div></dl>
      {note && <p className="mt-2 text-[13px] text-muted-foreground">{month ? "\u00a0" : note}</p>}</div>
    <ol className="flex min-w-0 flex-1 basis-full items-end justify-end gap-0.5 @xl:gap-1 @3xl:basis-0" onPointerLeave={() => setHovered(null)}>{months.map(item => <li key={item.key} className="max-w-12 flex-1">
      <Link href={item.href} scroll={false} aria-label={`${item.name}: ${formatMoney(item.outMinor, currency, locale)} out, ${formatMoney(item.inMinor, currency, locale)} in`} aria-current={item.selected ? "true" : undefined}
        onPointerEnter={() => setHovered(item.key)} onFocus={() => setHovered(item.key)} onBlur={() => setHovered(null)}
        className={cn("block rounded-lg px-0.5 @xl:px-1 pb-1 pt-1.5 text-center transition-colors hover:bg-muted", item.selected && "bg-muted")}>
        <span className="flex h-[52px] items-end justify-center gap-[3px]">
          <span data-part="chart-bar" className={cn("w-2 rounded-t-[3px] transition-colors", any && !item.selected ? "bg-foreground/25" : "bg-foreground")} style={{ height: height(item.outMinor) }} />
          <span data-part="chart-bar" className={cn("w-2 rounded-t-[3px]", any && !item.selected ? "bg-success/30" : "bg-success")} style={{ height: height(item.inMinor) }} /></span>
        <span className={cn("mt-1 block whitespace-nowrap text-[11px] in-[li:nth-child(even)]:@max-xl:invisible", item.selected ? "font-medium text-foreground" : "text-subtle")}>{item.label}</span>
      </Link></li>)}</ol></div>
  </section>;
}

export type NetWorthPoint = { date: string; label: string; amount: string; y: number; uncertain?: string };
export type ChartMarker = { index: number; side: "BUY" | "SELL"; label: string };
const WIDTH = 640, NET_WORTH_HEIGHT = 140, PAD = 6;
export function NetWorthChart({ points, label, markers = [], byDate = false, fill = false }: { points: NetWorthPoint[]; label: string; markers?: ChartMarker[]; byDate?: boolean; fill?: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const gradient = useId();
  const values = points.map(point => point.y);
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const positions = points.map((point, index) => byDate ? Date.parse(point.date) : index);
  const start = positions[0] ?? 0, length = (positions.at(-1) ?? 0) - start;
  const x = (index: number) => length ? (((positions[index] ?? start) - start) / length) * WIDTH : WIDTH / 2;
  const y = (value: number) => NET_WORTH_HEIGHT - PAD - ((value - min) / span) * (NET_WORTH_HEIGHT - PAD * 2);
  const line = points.map((point, index) => `${x(index).toFixed(1)},${y(point.y).toFixed(1)}`).join(" ");
  const pick = (clientX: number, rect: DOMRect) => {
    const target = ((clientX - rect.left) / rect.width) * WIDTH;
    setActive(points.reduce((best, _, index) => Math.abs(x(index) - target) < Math.abs(x(best) - target) ? index : best, 0));
  };
  const shown = active === null ? null : points[active];
  const move = (step: number) => setActive(current => Math.max(0, Math.min(points.length - 1, (current ?? points.length) + step)));
  return <div className={fill ? "relative flex h-full flex-col" : "relative"} onPointerLeave={() => setActive(null)}>
    <svg role="img" aria-label={`${label}.${points.some(point => point.uncertain) ? " Some days can't be proven and are marked." : ""} Use the arrow keys to read each point.`} tabIndex={0} onBlur={() => setActive(null)}
      onKeyDown={event => { const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0; if (step) { event.preventDefault(); move(step); } }} viewBox={`0 0 ${WIDTH} ${NET_WORTH_HEIGHT}`} preserveAspectRatio="none" className={`${fill ? "min-h-12 flex-1" : "h-[140px]"} w-full cursor-crosshair touch-pan-y overflow-visible rounded text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
      onPointerMove={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} onPointerDown={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())}>
      <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="currentColor" stopOpacity={0.09} /><stop offset="100%" stopColor="currentColor" stopOpacity={0} /></linearGradient></defs>
      <polygon points={`0,${NET_WORTH_HEIGHT} ${line} ${WIDTH},${NET_WORTH_HEIGHT}`} fill={`url(#${gradient})`} />
      <polyline points={line} pathLength={1} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      {points.map((point, index) => point.uncertain ? <line key={point.date} data-uncertain="true" x1={x(index)} x2={x(index)} y1={0} y2={NET_WORTH_HEIGHT} stroke="var(--color-warning)" strokeOpacity={0.45} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" /> : null)}
      {active !== null && <line x1={x(active)} x2={x(active)} y1={0} y2={NET_WORTH_HEIGHT} stroke="var(--color-muted-foreground)" strokeOpacity={0.5} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
    </svg>
    {markers.map((marker, order) => <span key={order} aria-hidden="true" title={marker.label} data-marker={marker.side}
      className={`pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card ${marker.side === "BUY" ? "bg-success" : "bg-danger"}`}
      style={{ left: `${(x(marker.index) / WIDTH) * 100}%`, top: `${(y(points[marker.index].y) / NET_WORTH_HEIGHT) * 100}%` }} />)}
    {shown && <>
      <span aria-hidden="true" className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-foreground"
        style={{ left: `${(x(active!) / WIDTH) * 100}%`, top: `${(y(shown.y) / NET_WORTH_HEIGHT) * 100}%` }} />
      <ChartTooltip values={[{ text: shown.amount }]} label={shown.label} note={shown.uncertain && <p className="mt-1 w-36 text-[11px] text-warning">Not proven: {shown.uncertain}</p>}
        style={{ left: `clamp(0px, calc(${(x(active!) / WIDTH) * 100}% - 4.5rem), calc(100% - 9rem))`, top: `max(0px, calc(${(y(shown.y) / NET_WORTH_HEIGHT) * 100}% - 4.75rem))` }} />
    </>}
    {points.length > 1 && <p className="mt-1 flex justify-between gap-4 text-[11.5px] text-subtle"><span>{points[0]?.label}</span><span>{points.at(-1)?.label}</span></p>}
  </div>;
}

const PACE_HEIGHT = 180;
export function PaceChart({ now, before, nowName, beforeName, currency, locale }: { now: string[]; before: string[]; nowName: string; beforeName: string; currency: string; locale: string }) {
  const [active, setActive] = useState<number | null>(null);
  const days = Math.max(now.length, before.length, 28);
  const high = Math.max(1, ...[...now, ...before].map(Number)) * 1.08, low = Math.min(0, ...[...now, ...before].map(Number));
  const x = (index: number) => (index / (days - 1)) * 100, y = (minor: number) => PACE_HEIGHT - ((minor - low) / (high - low)) * PACE_HEIGHT;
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
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0" style={{ height: PACE_HEIGHT }}>{(high > 2 ? niceTicks(low, high) : []).filter(tick => tick > 0).map(tick => <div key={tick} className="absolute inset-x-0 border-t border-border/70" style={{ top: y(tick) }}><span className="absolute -top-[18px] right-0 z-10 text-[11px] text-subtle">{formatWholeMoney(BigInt(Math.round(tick)), currency, locale)}</span></div>)}</div>
      <svg role="img" aria-label={`Spending by day: ${nowName} and ${beforeName}. Use the arrow keys to read each day.`} tabIndex={0} viewBox={`0 0 100 ${PACE_HEIGHT}`} preserveAspectRatio="none" style={{ height: PACE_HEIGHT }} onKeyDown={onKeyDown} onBlur={() => setActive(null)}
        onPointerMove={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} className="relative block w-full cursor-crosshair touch-pan-y overflow-visible rounded-md">
        <line x1="0" x2="100" y1={y(0)} y2={y(0)} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <polyline points={line(before)} fill="none" className="stroke-subtle/60" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {now.length > 1 && <polyline data-part="chart-line" points={line(now)} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0" style={{ height: PACE_HEIGHT }}>
        {active !== null && <span className="absolute inset-y-0 w-px bg-foreground/25" style={{ left: `${x(active)}%` }} />}
        {now[tip] !== undefined && <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-background bg-foreground" style={{ left: `${x(tip)}%`, top: y(Number(now[tip])) }} />}</div>
      <div aria-hidden="true" className="relative mt-2 h-4 text-[11.5px] text-subtle">{[1, 8, 15, 22, 29].filter(day => day <= days).map(day => <span key={day} className={day === 1 ? "absolute" : "absolute -translate-x-1/2 whitespace-nowrap"} style={{ left: `${x(day - 1)}%` }}>{day}</span>)}</div>
    </div>
  </div>;
}
