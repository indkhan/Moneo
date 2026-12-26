import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { NetWorthChart } from "@/components/net-worth-chart";
import { Ring } from "@/components/ui/ring";
import { listRow, quietAction, Section } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { calendarDate } from "@/lib/finance/calendar";
import type { RateBook } from "@/lib/finance/fx";
import type { WealthItem } from "@/lib/finance/wealth";
import { PERIODS, toMinor } from "@/lib/scalable/server";
import type { ScalablePortfolio } from "@/lib/scalable/portfolio";
import { cn } from "@/lib/utils";
import { gainOf, gainTone, percentText, WealthItemRow, type FormChoices } from "./items";

const share = (part: bigint, whole: bigint) => whole > 0n ? Number(part * 10000n / whole) / 100 : 0;

export function Investments({ portfolio, positions, others, choices, book, history, calculatedBefore, historyFailed, syncedAt, active, locale, timeZone }: {
  portfolio: ScalablePortfolio | null; positions: { item: WealthItem; href: string }[]; others: WealthItem[]; choices: FormChoices; book: RateBook; history: { date: string; value: bigint }[];
  calculatedBefore: string | null; historyFailed: boolean; syncedAt: string | null; active: boolean; locale: string; timeZone: string;
}) {
  const rest = others.map(item => <WealthItemRow key={item.id} item={item} choices={choices} book={book} />);
  if (!portfolio) return <Section title="Investments"><ul>{rest}</ul></Section>;
  const { money, date, dayMonth, dateTime } = displayFormat(locale, timeZone), currency = portfolio.currency, show = (minor: bigint | string) => money(minor, currency);
  const signed = (minor: bigint, code = currency) => `${minor > 0n ? "+" : ""}${money(minor, code)}`;
  const total = BigInt(portfolio.totalMinor), cash = BigInt(portfolio.cashMinor), crypto = BigInt(portfolio.cryptoMinor), latest = portfolio.performance.find(entry => entry.timeframe === "INTRADAY");
  const moved = latest ? BigInt(latest.returnMinor) : null, movedOn = portfolio.valuedAt ? calendarDate(portfolio.valuedAt, timeZone) : null;
  const periods = Object.entries(PERIODS).flatMap(([key, label]) => { const entry = key !== "INTRADAY" && portfolio.performance.find(item => item.timeframe === key); return entry ? [{ label, minor: BigInt(entry.returnMinor) }] : []; });
  const plain = (name: string, minor: bigint) => <li className="-mx-2.5 flex min-h-12 items-center gap-3 px-2.5 text-sm"><Ring share={share(minor, total)} className="size-7" tone="stroke-foreground/50" /><span className="flex-1 font-medium">{name}</span><span>{show(minor)}</span><span className="size-4" /></li>;
  return <Section title="Investments" action={<Link href="/money/accounts#scalable" title={syncedAt ? `Synced ${dateTime(syncedAt)}` : undefined} className={cn(quietAction, !active && "text-warning")}>{active ? "Scalable" : "Scalable, sign in again"}<ChevronRight className="size-3.5" aria-hidden="true" /></Link>}>
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1"><span className="display-figure text-[28px]">{show(total)}</span>{moved !== null && <span className={cn("text-sm", gainTone(moved))}>{signed(moved)} {percentText(total - moved > 0n ? share(moved, total - moved) : null, locale)} <span className="text-muted-foreground">{!movedOn || movedOn === calendarDate(new Date(), timeZone) ? "today" : `on ${dayMonth(movedOn)}`}</span></span>}</p>
    {history.length > 1 && <div className="mt-4"><NetWorthChart label={`Portfolio value in ${currency} by day`} byDate points={history.map(point => ({ date: point.date, label: `${date(point.date)}${calculatedBefore && point.date < calculatedBefore ? " · calculated" : ""}`, amount: show(point.value), y: Number(point.value) }))} /></div>}
    {historyFailed && <p className="mt-1 text-[13px] text-muted-foreground">Older days could not be updated.</p>}
    {periods.length > 0 && <dl aria-label="Gain or loss by period" className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">{periods.map(period => <div key={period.label}><dt className="text-muted-foreground">{period.label}</dt><dd className={gainTone(period.minor)}>{signed(period.minor)}</dd></div>)}</dl>}
    <ul className="mt-4">
      {positions.map(({ item, href }) => { const value = BigInt(item.amount_minor), gain = gainOf(item); return <li key={item.id}><Link href={href} scroll={false} className={listRow}>
        <Ring share={share(value, total)} className="size-7" /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{item.name}</span><span className="block text-xs text-muted-foreground">{item.quantity_text}{item.unit_price_text ? ` × ${money(toMinor(item.unit_price_text, item.currency_code), item.currency_code)}` : ""}</span></span>
        <span className="shrink-0 text-right"><span className="block">{money(value, item.currency_code)}</span>{gain && <span className={cn("block text-xs", gainTone(gain.minor))}>{signed(gain.minor, item.currency_code)} {percentText(gain.percent, locale)}</span>}</span><ChevronRight className="size-4 text-subtle" aria-hidden="true" /></Link></li>; })}
      {crypto > 0n && plain("Crypto", crypto)}{plain("Cash to invest", cash)}{rest}
    </ul>
    <div className="mt-3 flex flex-wrap items-start gap-x-5 gap-y-1 text-sm">
      <Link href="/money/wealth?position=portfolio" scroll={false} className={`${quietAction} -ml-2`}>Day by day</Link>
      {!!portfolio.activity?.length && <details className="group open:order-last open:basis-full"><summary className={`${quietAction} -ml-2 cursor-pointer list-none group-open:text-foreground`}>Trades and payouts</summary><ul className="mt-1 divide-y divide-border">{portfolio.activity.slice(0, 12).map(row => <li key={row.id} className="flex items-baseline justify-between gap-3 py-2">
        <span className="min-w-0 truncate"><span className="mr-2 text-muted-foreground">{dayMonth(row.date)}</span><span className="capitalize">{row.type}</span>{row.shares ? ` ${row.shares}` : ""} <span className="text-muted-foreground">{row.description}</span>{row.status !== "SETTLED" && <span className="text-warning"> {row.status.toLowerCase()}</span>}</span>
        {row.amountMinor !== null && <span className={BigInt(row.amountMinor) > 0n ? "text-success" : undefined}>{signed(BigInt(row.amountMinor), row.currencyCode)}</span>}</li>)}</ul></details>}
      {!!portfolio.watchlist?.length && <details className="group open:order-last open:basis-full"><summary className={`${quietAction} -ml-2 cursor-pointer list-none group-open:text-foreground`}>Watchlist</summary><ul className="mt-1 divide-y divide-border">{portfolio.watchlist.map(item => <li key={item.isin} className="flex items-baseline justify-between gap-3 py-2">
        <span className="min-w-0 truncate">{item.name}</span><span className="shrink-0">{item.priceMinor ? money(item.priceMinor, item.currencyCode) : "—"}{item.dayPercent !== null && <span className={cn("ml-2", item.dayPercent > 0 ? "text-success" : item.dayPercent < 0 ? "text-danger" : "text-muted-foreground")}>{percentText(item.dayPercent, locale)}</span>}</span></li>)}</ul></details>}
    </div>
  </Section>;
}
