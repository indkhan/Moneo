"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatMoney, minorFromMajor } from "@/lib/finance/format";
import { linkHref, type LinkTarget } from "@/lib/cards/links";
import { CHART_COLORS, ChartTooltip } from "@/components/chart-tooltip";

type Series = { name: string; values: (number | null)[]; color?: string; to?: LinkTarget };
export type CardChartProps = { type: "line" | "area" | "bar" | "hbar" | "donut" | "sparkline"; labels: string[]; series: Series[]; stacked?: boolean; axis?: boolean; currency?: string; minor?: boolean; locale?: string; height?: number; className?: string; style?: React.CSSProperties };

const PALETTE = CHART_COLORS;
const W = 600;

export function format(value: number | null | undefined, currency?: string, minor?: boolean, locale?: string) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (!currency) return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  return formatMoney(minor ? BigInt(Math.round(value)) : minorFromMajor(value, currency), currency, locale);
}

export function CardChart({ type, labels, series, stacked, axis, currency, minor, locale, height, className, style }: CardChartProps) {
  const shown = (value: number | null | undefined) => format(value, currency, minor, locale);
  const [active, setActive] = useState<number | null>(null);
  const router = useRouter();
  const gradient = useId();
  const go = (target?: LinkTarget) => { if (target) router.push(linkHref(target)); };
  const colors = series.map((item, index) => item.color ?? PALETTE[index % PALETTE.length]);
  const count = Math.max(labels.length, ...series.map(item => item.values.length));
  const tooltip = active !== null && <ChartTooltip label={labels[active]} values={series.map((item, index) => ({ text: `${series.length > 1 ? `${item.name} ` : ""}${shown(item.values[active])}`, color: colors[index] }))}
    style={{ top: 0, left: `clamp(0px, calc(${((active + 0.5) / count) * 100}% - 4rem), calc(100% - 8rem))` }} />;
  const linked = series.filter((item): item is Series & { to: LinkTarget } => !!item.to);
  const legend = linked.length > 0 && <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">{linked.map(item => <li key={item.name}>
    <Link href={linkHref(item.to)} className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground hover:underline"><span aria-hidden="true" className="size-2 rounded-full" style={{ background: colors[series.indexOf(item)] }} />{item.name}</Link></li>)}</ul>;

  if (type === "donut") {
    const values = series[0].values.map(value => Math.max(0, value ?? 0));
    const total = values.reduce((sum, value) => sum + value, 0) || 1;
    const starts = values.map((_, index) => values.slice(0, index).reduce((sum, value) => sum + (value / total) * 100, 0));
    const size = height ?? 140;
    return <div className={className} style={style}><div className="relative flex items-center gap-4" onPointerLeave={() => setActive(null)}>
      <svg viewBox="0 0 42 42" width={size} height={size} role="img" aria-label={series[0].name} className="shrink-0 -rotate-90">
        <circle cx="21" cy="21" r="15.915" fill="none" stroke="var(--color-muted)" strokeWidth="6" />
        {values.map((value, index) => {
          const share = (value / total) * 100, dash = `${share} ${100 - share}`, start = starts[index];
          return <circle key={index} cx="21" cy="21" r="15.915" fill="none" stroke={PALETTE[index % PALETTE.length]} strokeWidth={active === index ? 7.5 : 6}
            strokeDasharray={dash} strokeDashoffset={-start} onPointerEnter={() => setActive(index)} onClick={() => go(series[0].to)} className={`transition-[stroke-width] ${series[0].to ? "cursor-pointer" : ""}`} />;
        })}
      </svg>
      <ul className="min-w-0 flex-1 space-y-1 text-xs">{values.map((value, index) => <li key={index} onPointerEnter={() => setActive(index)} className={`flex items-center gap-2 ${active === null || active === index ? "" : "opacity-50"}`}>
        <span className="size-2 shrink-0 rounded-full" style={{ background: PALETTE[index % PALETTE.length] }} /><span className="min-w-0 flex-1 truncate">{labels[index]}</span><span className="tabular-nums">{shown(value)}</span></li>)}</ul>
    </div>{legend}</div>;
  }

  if (type === "hbar") {
    const values = series[0].values;
    const max = Math.max(...values.map(value => Math.abs(value ?? 0)), 1);
    return <div className={className} style={style}><ul className="space-y-2 text-sm">{values.map((value, index) => <li key={index} onClick={() => go(series[0].to)} className={series[0].to ? "cursor-pointer" : undefined}>
      <div className="flex justify-between gap-3"><span className="truncate">{labels[index]}</span><span className="shrink-0 tabular-nums">{shown(value)}</span></div>
      <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${(Math.abs(value ?? 0) / max) * 100}%`, background: colors[0] }} /></div>
    </li>)}</ul>{legend}</div>;
  }

  const h = height ?? (type === "sparkline" ? 40 : 140);
  const totals = Array.from({ length: count }, (_, index) => series.reduce((sum, item) => sum + Math.max(0, item.values[index] ?? 0), 0));
  const all = stacked && type === "bar" ? totals : series.flatMap(item => item.values.filter((value): value is number => value !== null));
  const min = type === "bar" ? Math.min(0, ...all) : Math.min(...all), max = Math.max(...all, min + 1);
  const y = (value: number) => h - 2 - ((value - min) / (max - min)) * (h - 4);
  const x = (index: number) => count === 1 ? W / 2 : (index / (count - 1)) * W;
  const band = W / Math.max(count, 1);
  const pick = (event: React.PointerEvent<HTMLDivElement>) => { const rect = event.currentTarget.getBoundingClientRect(); setActive(Math.max(0, Math.min(count - 1, Math.floor(((event.clientX - rect.left) / rect.width) * count)))); };
  const nearest = (event: React.MouseEvent<HTMLDivElement>) => {
    if (type === "bar" || !linked.length) return;
    const rect = event.currentTarget.getBoundingClientRect(), at = Math.max(0, Math.min(count - 1, Math.floor(((event.clientX - rect.left) / rect.width) * count)));
    const pointer = ((event.clientY - rect.top) / rect.height) * h;
    go(linked.reduce((best, item) => Math.abs(y(item.values[at] ?? min) - pointer) < Math.abs(y(best.values[at] ?? min) - pointer) ? item : best).to);
  };
  return <div className={className} style={style}>
    <div className={`relative ${linked.length && type !== "bar" ? "cursor-pointer" : ""}`} onPointerMove={type === "sparkline" ? undefined : pick} onPointerLeave={() => setActive(null)} onClick={nearest}>
      <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" role="img" aria-label={series.map(item => item.name).join(", ")} className="block w-full overflow-visible" style={{ height: h }}>
        {type === "bar" ? series.map((item, seriesIndex) => item.values.map((value, index) => {
          if (value === null) return null;
          const below = stacked ? series.slice(0, seriesIndex).reduce((sum, other) => sum + Math.max(0, other.values[index] ?? 0), 0) : 0;
          const width = stacked ? band * 0.62 : (band * 0.62) / series.length;
          const left = index * band + band * 0.19 + (stacked ? 0 : seriesIndex * width);
          const top = y(below + Math.max(0, value)), bottom = y(below + Math.min(0, value));
          return <rect key={`${seriesIndex}-${index}`} x={left} y={top} width={width} height={Math.max(1, bottom - top)} rx={2} fill={colors[seriesIndex]} opacity={active === null || active === index ? 1 : 0.45}
            onClick={() => go(item.to)} className={item.to ? "cursor-pointer" : undefined} />;
        })) : series.map((item, seriesIndex) => {
          const points = item.values.map((value, index) => value === null ? null : `${x(index).toFixed(1)},${y(value).toFixed(1)}`).filter(Boolean).join(" ");
          return <g key={item.name}>
            {type === "area" && <>
              <defs><linearGradient id={`${gradient}-${seriesIndex}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={colors[seriesIndex]} stopOpacity={0.22} /><stop offset="100%" stopColor={colors[seriesIndex]} stopOpacity={0} /></linearGradient></defs>
              <polygon points={`${x(0)},${h} ${points} ${x(item.values.length - 1)},${h}`} fill={`url(#${gradient}-${seriesIndex})`} />
            </>}
            <polyline points={points} className="glow" style={{ color: colors[seriesIndex] }} fill="none" stroke={colors[seriesIndex]} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </g>;
        })}
        {active !== null && type !== "bar" && <line x1={x(active)} x2={x(active)} y1={0} y2={h} stroke="var(--color-muted-foreground)" strokeOpacity={0.5} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
      </svg>
      {tooltip}
    </div>
    {axis !== false && type !== "sparkline" && labels.length > 1 && <p className="mt-2 flex justify-between font-mono text-[11px] text-subtle"><span>{labels[0]}</span>{labels.length > 2 && <span>{labels[Math.floor((labels.length - 1) / 2)]}</span>}<span>{labels.at(-1)}</span></p>}
    {legend}
  </div>;
}
