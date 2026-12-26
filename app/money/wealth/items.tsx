import type { ComponentProps } from "react";
import { ghostButton } from "@/components/form-styles";
import { SafeForm } from "@/components/app-shell";
import { CategoryTile, InBase, listRow, Ring, quietAction, Section, Inspector, DeltaText, TONE } from "@/components/ui/page";
import { Drawer } from "@/components/ui/drawer";
import { displayFormat } from "@/lib/display-format";
import type { RateBook } from "@/lib/finance/fx";
import { carriedDebtPayments, currentOn, type WealthItem } from "@/lib/finance/wealth";
import { cn } from "@/lib/utils";
import { removeWealthItemSafely, keepRepaymentSafely } from "./actions";
import { randomUUID } from "node:crypto";
import { WealthFields } from "./worth-chart";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { NetWorthChart } from "@/components/forecast-chart";
import { calendarDate } from "@/lib/finance/calendar";
import { PERIODS, toMinor } from "@/lib/scalable/server";
import { type ScalablePortfolio, loadHolding, type HoldingView } from "@/lib/scalable/portfolio";
import type { Discrepancy, UnresolvedTransfer } from "@/lib/finance/net-worth-source";
import { OwedAmount } from "@/app/money/people/person-panel";
import { Avatar, personHref, type PersonSummary } from "@/app/money/shared-expenses/people-ui";
import { ScalablePositionNews, ValueHistory, ScalablePositionChart } from "@/components/scalable-position-chart";
import { requireWorkspace } from "@/lib/auth";
import type { ValueHistoryView } from "@/lib/scalable/sync";

export type FormChoices = Omit<ComponentProps<typeof WealthForm>, "kind" | "item">;
function gainOf(item: WealthItem) {
  if (item.cost_basis_minor === null) return null;
  const cost = BigInt(item.cost_basis_minor), minor = BigInt(item.amount_minor) - cost;
  return { minor, percent: cost > 0n ? Number(minor * 10000n / cost) / 100 : null };
}
const gainTone = (minor: bigint) => minor > 0n ? "text-success" : minor < 0n ? "text-danger" : "text-muted-foreground";
const percentText = (value: number | null, locale: string) => value === null ? "" : `${value > 0 ? "+" : ""}${value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
function repayments(item: WealthItem, today: string) {
  if (item.kind !== "debt" || !item.next_payment_on || !item.annual_rate_text || !item.monthly_payment_minor || BigInt(item.monthly_payment_minor) <= 0n) return [];
  try {
    return carriedDebtPayments({ principalMinor: BigInt(item.amount_minor), annualRate: item.annual_rate_text, monthlyPaymentMinor: BigInt(item.monthly_payment_minor), nextPaymentOn: item.next_payment_on, asOf: item.as_of }, today, 365);
  } catch { return null; }
}
export function WealthItemRow({ item, choices, book }: { item: WealthItem; choices: FormChoices; book: RateBook }) {
  const locale = choices.locale ?? "en", { money, date } = displayFormat(locale), gain = gainOf(item), payments = repayments(item, choices.today);
  const note = [item.linked_account_id ? "Inside an account" : item.as_of > choices.today ? `Counts from ${date(item.as_of)}` : currentOn(item, choices.today) ? "" : `Valued ${date(item.as_of)}`,
    item.kind === "holding" && item.unit_price_text ? `${item.quantity_text} × ${item.unit_price_text}` : "", item.kind === "debt" && BigInt(item.monthly_payment_minor ?? "0") > 0n ? `${money(item.monthly_payment_minor ?? "0", item.currency_code)} a month` : ""].filter(Boolean).join(" · ");
  return <li><Drawer key={item.version} title={item.name} hash={`item-${item.id}`} triggerClassName={`${listRow} w-[calc(100%+1.25rem)] text-left`} trigger={<><CategoryTile name={item.kind === "debt" ? "loan" : item.kind === "holding" ? "investment" : item.name} />
    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{item.name}</span>{note && <span className="block truncate text-xs text-muted-foreground">{note}</span>}</span>
    <span className="shrink-0 text-right"><InBase minor={BigInt(item.amount_minor)} currency={item.currency_code} book={book} date={choices.today} locale={locale} />{gain && <span className={cn("block text-xs", gainTone(gain.minor))}>{gain.minor > 0n ? "+" : ""}{money(gain.minor, item.currency_code)} {percentText(gain.percent, locale)}</span>}</span></>}>
    {payments === null && <p className="mb-4 text-sm text-warning">The repayment date has passed. Update it to see what is left.</p>}
    {!!payments?.length && <table className="mb-6 w-full text-[13px]"><thead><tr className="text-left text-muted-foreground"><th className="pb-1 font-normal">Next</th><th className="pb-1 text-right font-normal">Payment</th><th className="pb-1 text-right font-normal">Interest</th><th className="pb-1 text-right font-normal">Left</th></tr></thead>
      <tbody>{payments.slice(0, 3).map(payment => <tr key={payment.date}><th scope="row" className="py-1 text-left font-normal">{date(payment.date)}</th>{[payment.paymentMinor, payment.interestMinor, payment.remainingMinor].map((minor, at) => <td key={at} className="py-1 text-right">{money(minor, item.currency_code)}</td>)}</tr>)}</tbody></table>}
    <WealthForm kind={item.kind} item={item} {...choices} />
    <SafeForm action={removeWealthItemSafely} className="mt-4"><input type="hidden" name="id" value={item.id} /><input type="hidden" name="version" value={item.version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} /><button aria-label={`Remove ${item.name}`} className={`${ghostButton} -ml-3 text-danger`}>Remove</button></SafeForm>
  </Drawer></li>;
}

export function WealthForm(props: Omit<ComponentProps<typeof WealthFields>, "itemId" | "requestId">) {
  return <WealthFields {...props} itemId={props.item?.id ?? randomUUID()} requestId={randomUUID()} />;
}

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

export function NetWorthProblems({ findings, unresolved, unbalanced, missing, locale }: { findings: Discrepancy[]; unresolved: UnresolvedTransfer[]; unbalanced: number; missing: string[]; locale: string }) {
  const { money, dayMonth } = displayFormat(locale);
  if (!findings.length && !unresolved.length && !unbalanced && !missing.length) return null;
  const line = "flex min-h-12 items-center justify-between gap-3 text-sm";
  return <Section title="Check"><ul className="divide-y divide-border">
    {unbalanced > 0 && <li className={line}><span>{unbalanced} account{unbalanced === 1 ? "" : "s"} without a balance</span><Link href="/money/accounts#needs-balance" className={quietAction}>Set<ChevronRight className="size-3.5" aria-hidden="true" /></Link></li>}
    {missing.length > 0 && <li className={line}><span>Not in the total: {missing.join(", ")}</span><Link href="/plan/currency" className={quietAction}>Rates<ChevronRight className="size-3.5" aria-hidden="true" /></Link></li>}
    {findings.map(finding => <li key={finding.key} className={line}><details className="min-w-0"><summary className="cursor-pointer list-none truncate">{finding.title}</summary><p className="pb-3 text-[13px] text-muted-foreground">{finding.detail}</p></details>
      <span className="flex shrink-0 items-center">{finding.repaymentId && <SafeForm action={keepRepaymentSafely}><input type="hidden" name="repaymentId" value={finding.repaymentId} /><button className={quietAction}>It’s right</button></SafeForm>}<Link href={finding.href} className={quietAction}>Open<ChevronRight className="size-3.5" aria-hidden="true" /></Link></span></li>)}
    {unresolved.length > 0 && <li className="text-sm"><details><summary className={`${line} cursor-pointer list-none`}>{unresolved.length === 1 ? "1 transfer" : `${unresolved.length} transfers`} still on the way<ChevronRight className="mr-2 size-3.5 text-muted-foreground" aria-hidden="true" /></summary>
      <ul className="pb-3">{unresolved.map(item => <li key={item.key} className="flex items-baseline justify-between gap-3 py-1 text-[13px]"><span className="min-w-0 truncate"><span className="mr-2 text-muted-foreground">{dayMonth(item.date)}</span>{item.label}</span><span className="shrink-0">{money(item.amountMinor, item.currencyCode)}</span></li>)}</ul></details></li>}
  </ul></Section>;
}

const SHOWN = 5;
export function People({ people, book, today, locale }: { people: PersonSummary[]; book: RateBook; today: string; locale: string }) {
  return <Section title="People" action={<Link href="/money/people" className={quietAction}>{people.length > SHOWN ? `All ${people.length}` : "People"}<ChevronRight className="size-3.5" aria-hidden="true" /></Link>}>
    <ul>{people.slice(0, SHOWN).map(person => <li key={person.personId}><Link href={personHref(person.personId)} className={listRow}><Avatar name={person.personName} size="sm" /><span className="min-w-0 flex-1 truncate font-medium">{person.personName}</span><OwedAmount summary={person} book={book} today={today} locale={locale} /></Link></li>)}</ul></Section>;
}

export async function PositionPanel({ isin, item }: { isin: string | null; item: WealthItem | null }) {
  const { supabase, workspace } = await requireWorkspace();
  if (!item) return <Inspector label="Position" closeHref="/money/wealth"><p role="alert" className="text-sm">This position isn’t in your portfolio.</p></Inspector>;
  const { money } = displayFormat(workspace.locale, workspace.timezone), view = await loadHolding(supabase, workspace, item.id);
  return <Inspector label={item.name} closeHref="/money/wealth">
    <h2 className="text-lg font-semibold tracking-[-0.02em]">{item.name}</h2>
    <p className="mt-2"><span className="display-figure text-[34px]">{money(item.amount_minor, item.currency_code)}</span></p>
    <div className="mt-6 space-y-8">{view && <ScalableHoldingDetail view={view} />}{isin && <ScalablePositionNews isin={isin} />}</div>
  </Inspector>;
}
export function PortfolioPanel({ view, total }: { view: ValueHistoryView; total: string }) {
  return <Inspector label="Portfolio value" closeHref="/money/wealth">
    <h2 className="text-lg font-semibold tracking-[-0.02em]">Portfolio value</h2>
    <p className="mb-6 mt-2"><span className="display-figure text-[34px]">{total}</span></p>
    <ValueHistory view={view} label="Portfolio value by day" />
  </Inspector>;
}

const heading = "mb-3 text-[15px] font-semibold tracking-[-0.015em]";
function ScalableHoldingDetail({ view }: { view: HoldingView }) {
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
