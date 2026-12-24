"use client";

import Link from "next/link";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/finance/format";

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
