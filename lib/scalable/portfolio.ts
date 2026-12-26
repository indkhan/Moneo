import { createHash } from "node:crypto";
import { z } from "zod";
import { minorDigits } from "@/lib/finance/fx";
import { holdingValue, loadWealthItems, decimalRatio, type WealthItem } from "@/lib/finance/wealth";
import type { ReadonlyWorkspace } from "@/lib/auth";
import { activeScalableConnection, investmentsPortfolio, investmentsSecurity, investmentsTransactions, investmentsWatchlist, PERIODS, toMinor, type securityInput, withScalable } from "./server";
import type { ScalableMcp } from "./client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { displayFormat } from "@/lib/display-format";
import { loadWealthEvents, valuationHistory } from "@/lib/finance/net-worth";
import { serviceDb } from "@/lib/service-db";
import { calendarDate } from "@/lib/finance/calendar";
import { valueHistoryView, type ValueEntry, type ValueHistoryView } from "./sync";
import { absMinor } from "@/lib/finance/minor";
import type { HistoryRow } from "./history";

const money = z.number().finite();
export const holdingsSchema = z.object({
  holdings: z.array(z.object({
    isin: z.string().min(1), name: z.string().min(1), fifoPrice: money.nullable().optional(), valuation: money, valuationCurrency: z.string().regex(/^[A-Z]{3}$/),
    currentQuote: z.object({ currency: z.string().regex(/^[A-Z]{3}$/), midPrice: money }), position: z.object({ filled: money }),
  })),
  cryptoHoldings: z.array(z.object({ ticker: z.string(), name: z.string(), position: z.object({ filled: money }).nullable() })).default([]),
});
export const overviewSchema = z.object({
  valuation: z.object({ total: money, securities: money.default(0), crypto: money.default(0) }),
  timestamps: z.object({ valuationTimestampUtc: z.string(), inventoryTimestampUtc: z.string() }).partial().optional(),
  performance: z.array(z.object({ timeframe: z.string(), simpleAbsoluteReturn: money.nullable() })).default([]),
});
export const cashSchema = z.object({ cash: z.object({ cashBalance: money }) });
export type ScalableSnapshot = { holdings: z.infer<typeof holdingsSchema>; overview: z.infer<typeof overviewSchema>; cash: z.infer<typeof cashSchema> };
export function decimalText(value: number) {
  const text = String(Math.abs(value));
  return text.includes("e") ? Math.abs(value).toFixed(18).replace(/\.?0+$/, "") : text;
}
const minor = (value: number, currency: string) => BigInt(Math.round(value * 10 ** minorDigits(currency)));
export function scalableItemId(workspaceId: string, key: string) {
  const hex = createHash("sha256").update(`scalable:${workspaceId}:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export type ScalableWealthItem = { id: string; kind: "holding" | "asset" | "debt"; name: string; currency_code: string; amount_minor: string;
  quantity_text: string | null; unit_price_text: string | null; cost_basis_minor: string | null; as_of: string; annual_rate_text?: string; monthly_payment_minor?: string };
export function scalableWealth({ holdings, overview, cash }: ScalableSnapshot, workspaceId: string, asOf: string, currency = "EUR") {
  const unsupported = holdings.holdings.flatMap(holding => [
    ...(holding.position.filled < 0 ? [`${holding.name} is a short position, which isn't counted.`] : []),
    ...(holding.position.filled > 0 && holding.currentQuote.currency !== currency ? [`${holding.name} is priced in ${holding.currentQuote.currency}, so it doesn't add up with the ${currency} total.`] : []),
  ]);
  const items: ScalableWealthItem[] = holdings.holdings.filter(holding => holding.position.filled > 0).map(holding => {
    const quantity = decimalText(holding.position.filled), price = decimalText(holding.currentQuote.midPrice), code = holding.currentQuote.currency;
    return { id: scalableItemId(workspaceId, `isin:${holding.isin}`), kind: "holding", name: Array.from(holding.name).slice(0, 120).join(""), currency_code: code,
      amount_minor: holdingValue(quantity, price, code).toString(), quantity_text: quantity, unit_price_text: price,
      cost_basis_minor: holding.fifoPrice ? minor(holding.fifoPrice * holding.position.filled, code).toString() : null, as_of: asOf };
  });
  const asset = (key: string, name: string, value: number): ScalableWealthItem => ({ id: scalableItemId(workspaceId, key), kind: "asset", name, currency_code: currency,
    amount_minor: minor(Math.max(value, 0), currency).toString(), quantity_text: null, unit_price_text: null, cost_basis_minor: null, as_of: asOf });
  const coins = holdings.cryptoHoldings.filter(coin => (coin.position?.filled ?? 0) > 0).map(coin => coin.name);
  if (overview.valuation.crypto > 0) items.push(asset("crypto", `Scalable crypto${coins.length ? ` (${coins.join(", ")})` : ""}`.slice(0, 120), overview.valuation.crypto));
  items.push(asset("cash", "Scalable cash", cash.cash.cashBalance));
  if (cash.cash.cashBalance < 0) items.push({ id: scalableItemId(workspaceId, "cash-owed"), kind: "debt", name: "Scalable cash owed", currency_code: currency, amount_minor: minor(cash.cash.cashBalance, currency).toString(),
    quantity_text: null, unit_price_text: null, cost_basis_minor: null, as_of: asOf, annual_rate_text: "0", monthly_payment_minor: "0" });
  const totalMinor = minor(overview.valuation.total, currency);
  const portfolio = {
    currency, asOf, valuedAt: overview.timestamps?.valuationTimestampUtc ?? null, inventoryAt: overview.timestamps?.inventoryTimestampUtc ?? null,
    totalMinor: totalMinor.toString(), differenceMinor: (totalMinor - items.reduce((sum, item) => sum + BigInt(item.amount_minor), 0n)).toString(), unsupported, securitiesMinor: minor(overview.valuation.securities, currency).toString(),
    cryptoMinor: minor(overview.valuation.crypto, currency).toString(), cashMinor: minor(cash.cash.cashBalance, currency).toString(),
    performance: overview.performance.flatMap(entry => entry.simpleAbsoluteReturn === null ? [] : [{ timeframe: entry.timeframe, returnMinor: minor(entry.simpleAbsoluteReturn, currency).toString() }]),
  };
  return { items, portfolio };
}
export type ScalableExtras = {
  activity?: { id: string; date: string; status: string; type: string; description: string | null; shares: string | null; amountMinor: string | null; currencyCode: string }[];
  watchlist?: { isin: string; name: string; priceMinor: string | null; currencyCode: string; dayPercent: number | null }[];
  knownItemIds?: string[]; itemIds?: string[];
};
export type ScalablePortfolio = Omit<ReturnType<typeof scalableWealth>["portfolio"], "differenceMinor" | "unsupported" | "inventoryAt"> & Partial<Pick<ReturnType<typeof scalableWealth>["portfolio"], "differenceMinor" | "unsupported" | "inventoryAt">> & ScalableExtras;

type Context = ReadonlyWorkspace;
const live = async <T>(context: Context, read: (mcp: ScalableMcp) => Promise<T>) => {
  const connection = await activeScalableConnection(context.workspace.id);
  if (!connection) throw new Error("Scalable is not connected");
  return withScalable(connection.id, context.workspace.id, read);
};
async function lastSync(context: Context) {
  const { data, error } = await context.supabase.from("scalable_connections").select("last_synced_at, portfolio").eq("workspace_id", context.workspace.id)
    .in("status", ["active", "expired", "error"]).not("portfolio", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Scalable has not synced yet");
  return { syncedAt: data.last_synced_at as string | null, portfolio: data.portfolio as ScalablePortfolio };
}
const isLive = (context: Context) => context.settings.artifact_scalable_data === "live";
const percent = (gain: bigint, cost: bigint) => cost > 0n ? Number(gain * 10000n / cost) / 100 : null;
export async function scalablePortfolio(context: Context) {
  if (isLive(context)) {
    return { dataFrom: "live" as const, syncedAt: null, ...await live(context, mcp => investmentsPortfolio(mcp)) };
  }
  const { syncedAt, portfolio } = await lastSync(context);
  const ids = portfolio.itemIds ?? [];
  const { data, error } = ids.length ? await context.supabase.from("wealth_items").select("name, currency_code, amount_minor::text, quantity_text, unit_price_text, cost_basis_minor::text")
    .eq("workspace_id", context.workspace.id).eq("kind", "holding").is("removed_at", null).in("id", ids) : { data: [], error: null };
  if (error) throw error;
  const positions = (data ?? []).map(item => {
    const value = BigInt(item.amount_minor), cost = item.cost_basis_minor === null ? null : BigInt(item.cost_basis_minor);
    return { name: item.name, shares: item.quantity_text, currencyCode: item.currency_code, priceMinor: item.unit_price_text ? toMinor(item.unit_price_text, item.currency_code) : null,
      valueMinor: item.amount_minor, costMinor: item.cost_basis_minor, gainMinor: cost === null ? null : (value - cost).toString(), gainPercent: cost === null ? null : percent(value - cost, cost) };
  }).sort((a, b) => Number(BigInt(b.valueMinor) - BigInt(a.valueMinor)));
  return { dataFrom: "last_sync" as const, syncedAt, valuedAt: portfolio.valuedAt, currencyCode: portfolio.currency, totalMinor: portfolio.totalMinor,
    securitiesMinor: portfolio.securitiesMinor, cryptoMinor: portfolio.cryptoMinor, cashMinor: portfolio.cashMinor,
    returns: Object.keys(PERIODS).flatMap(timeframe => { const entry = portfolio.performance.find(item => item.timeframe === timeframe);
      return entry ? [{ period: PERIODS[timeframe], returnMinor: entry.returnMinor }] : []; }),
    positions };
}
export async function scalableActivity(context: Context) {
  if (isLive(context)) return { dataFrom: "live" as const, syncedAt: null, items: (await live(context, mcp => investmentsTransactions(mcp, { limit: 20 }))).transactions };
  const { syncedAt, portfolio } = await lastSync(context);
  return { dataFrom: "last_sync" as const, syncedAt, items: portfolio.activity ?? [] };
}
export async function scalableWatchlist(context: Context) {
  if (isLive(context)) {
    const { items } = await live(context, mcp => investmentsWatchlist(mcp));
    return { dataFrom: "live" as const, syncedAt: null, items: items.map(item => ({ isin: item.isin, name: item.name, priceMinor: item.quote?.priceMinor ?? null, currencyCode: item.quote?.currencyCode ?? "EUR", dayPercent: item.dayPercent })) };
  }
  const { syncedAt, portfolio } = await lastSync(context);
  return { dataFrom: "last_sync" as const, syncedAt, items: portfolio.watchlist ?? [] };
}
export async function scalableSecurity(input: z.infer<typeof securityInput>, context: Context) {
  if (!isLive(context)) throw new Error("Live Scalable data is off in Settings");
  return { dataFrom: "live" as const, ...await live(context, mcp => investmentsSecurity(mcp, input)) as object };
}

type Workspace = { id: string; locale: string; timezone: string };
async function latestPortfolio(db: SupabaseClient, workspaceId: string): Promise<ScalablePortfolio | null> {
  const { data, error } = await db.from("scalable_connections").select("portfolio").eq("workspace_id", workspaceId).in("status", ["active", "expired", "error"])
    .not("portfolio", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.portfolio ?? null) as ScalablePortfolio | null;
}
async function storedIsin(db: SupabaseClient, workspaceId: string, itemId: string) {
  const results = await Promise.all([db.from("scalable_security_charts").select("isin").eq("workspace_id", workspaceId),
    db.from("scalable_security_trades").select("isin").eq("workspace_id", workspaceId)]);
  for (const result of results) if (result.error) throw new Error(result.error.message);
  return results.flatMap(result => result.data ?? []).map(row => row.isin as string).find(isin => scalableItemId(workspaceId, `isin:${isin}`) === itemId) ?? null;
}
async function pricedChart(db: SupabaseClient, workspaceId: string, isin: string | null): Promise<PositionChart> {
  if (!isin) return { periods: [], trades: [] };
  const [chart, details] = await Promise.all([loadPositionChart(db, workspaceId, isin),
    serviceDb().from("scalable_trade_details").select("provider_id, price_text").eq("workspace_id", workspaceId).eq("isin", isin)]);
  if (details.error) throw new Error(details.error.message);
  const prices = new Map((details.data ?? []).map(row => [row.provider_id, row.price_text]));
  return { ...chart, trades: chart.trades.map(trade => ({ ...trade, price: (trade.id ? prices.get(trade.id) : null) ?? null })) };
}
export async function loadHolding(db: SupabaseClient, workspace: Workspace, itemId: string): Promise<HoldingView | null> {
  const [items, events, { isin, chart }, portfolio] = await Promise.all([
    loadWealthItems(db, workspace.id), loadWealthEvents(db, workspace.id, itemId),
    storedIsin(db, workspace.id, itemId).then(async isin => ({ isin, chart: await pricedChart(db, workspace.id, isin) })), latestPortfolio(db, workspace.id),
  ]);
  const item = items.find(entry => entry.id === itemId && entry.kind === "holding");
  if (!item || !portfolio?.itemIds?.includes(itemId)) return null;
  return holdingView({ item, isin, events, chart, timeZone: workspace.timezone,
    format: displayFormat(workspace.locale, workspace.timezone), portfolioTotalMinor: portfolio.currency === item.currency_code ? BigInt(portfolio.totalMinor) : null });
}

type Format = { money: (minor: bigint | string, currency: string) => string; date: (value: string) => string; dateTime: (value: string) => string };
type HoldingTrade = PositionChart["trades"][number];
export type HoldingEvents = Parameters<typeof valuationHistory>[0];
export type HoldingView = {
  name: string; isin: string | null;
  facts: { label: string; value: string; direction?: Direction }[];
  history: ValueHistoryView; historyNote: string | null;
  periods: { label: string; from: string; then: string; now: string; change: Delta }[];
  prices: PositionChartView;
  trades: { when: string; side: "Bought" | "Sold"; quantity: string; price: string | null; amount: string | null }[];
};
const PERIOD_NAMES = { one_day: "Latest market day", seven_days: "1 week", one_month: "1 month", one_year: "1 year", max: "All time" };
const SCALE = 10n ** 18n, TOLERANCE = 10n ** 12n;
const scaled = (quantity: string) => { const ratio = decimalRatio(quantity); return ratio.numerator * SCALE / ratio.denominator; };
const decimalOf = (value: bigint) => `${value / SCALE}.${(value % SCALE).toString().padStart(18, "0")}`.replace(/\.?0+$/, "");
const signedShares = (trade: HoldingTrade) => trade.side === "BUY" ? scaled(trade.quantity) : -scaled(trade.quantity);
const byTime = (a: { at: string }, b: { at: string }) => Date.parse(a.at) - Date.parse(b.at);
function recordedEntries(item: WealthItem, events: HoldingEvents, timeZone: string): ValueEntry[] {
  const history = valuationHistory(events.filter(event => event.item_id === item.id), [item], timeZone) as (ReturnType<typeof valuationHistory>[number] & Pick<WealthItem, "quantity_text" | "unit_price_text">)[];
  const latest = new Map<string, (typeof history)[number]>();
  for (const row of history) {
    const known = latest.get(row.as_of);
    if (row.currency_code === item.currency_code && (!known || row.created_at > known.created_at)) latest.set(row.as_of, row);
  }
  const days = [...latest.values()].sort((a, b) => a.as_of.localeCompare(b.as_of));
  return days.slice(Math.max(days.findIndex(row => !row.removed), 0)).map(row => ({
    date: row.as_of, calculated: false, trades: [],
    valueMinor: row.removed ? 0n : BigInt(row.amount_minor),
    priceMinor: row.removed || !row.unit_price_text ? null : BigInt(toMinor(row.unit_price_text, item.currency_code)),
    shares: row.removed ? "0" : row.quantity_text,
  }));
}
function tradesAddUp(trades: HoldingTrade[], sharesNow: bigint) {
  let held = 0n;
  for (const trade of trades) {
    held += signedShares(trade);
    if (held < -TOLERANCE) return false;
  }
  return held - sharesNow <= TOLERANCE && sharesNow - held <= TOLERANCE;
}
function dailyPrices(chart: PositionChart, trades: HoldingTrade[], currency: string, timeZone: string) {
  const quotes = [...chart.periods.filter(period => period.currency === currency).flatMap(period => period.points),
    ...trades.flatMap(trade => trade.price ? [{ at: trade.at, price: trade.price }] : [])].sort(byTime);
  return [...new Map(quotes.map(quote => [calendarDate(quote.at, timeZone), quote.price]))].sort(([a], [b]) => a.localeCompare(b));
}
function calculatedEntries(chart: PositionChart, trades: HoldingTrade[], currency: string, timeZone: string, before: string | undefined): ValueEntry[] {
  const [first] = trades;
  if (!first) return [];
  const from = calendarDate(first.at, timeZone);
  const traded = trades.map(trade => ({ day: calendarDate(trade.at, timeZone), shares: signedShares(trade) }));
  return dailyPrices(chart, trades, currency, timeZone).filter(([date]) => date >= from && (!before || date < before)).map(([date, price]) => {
    const held = traded.reduce((sum, trade) => trade.day <= date ? sum + trade.shares : sum, 0n);
    const shares = held > TOLERANCE ? decimalOf(held) : "0";
    return { date, calculated: true, trades: [], shares, priceMinor: BigInt(toMinor(price, currency)), valueMinor: shares === "0" ? 0n : holdingValue(shares, price, currency) };
  });
}
function withTrades(entries: ValueEntry[], trades: HoldingTrade[], timeZone: string): ValueEntry[] {
  return entries.map((entry, index) => {
    const since = entries[index - 1]?.date;
    return { ...entry, trades: trades.filter(trade => { const day = calendarDate(trade.at, timeZone); return since ? day > since && day <= entry.date : day === entry.date; }) };
  });
}
export function holdingEntries({ item, events, chart, timeZone }: { item: WealthItem; events: HoldingEvents; chart: PositionChart; timeZone: string }): { entries: ValueEntry[]; note: string | null } {
  const recorded = recordedEntries(item, events, timeZone);
  const trades = [...chart.trades].sort(byTime);
  const complete = trades.length > 0 && !!item.quantity_text && tradesAddUp(trades, scaled(item.quantity_text));
  const calculated = complete ? calculatedEntries(chart, trades, item.currency_code, timeZone, recorded[0]?.date) : [];
  const note = complete ? null : trades.length
    ? "The stored trades don't add up to the shares you hold now (a transfer, split or older trade is missing), so Moneo can't work out values from before it first synced this holding."
    : "No trades of this holding are stored, so its value history starts at the first Scalable sync that saw it.";
  return { entries: withTrades([...calculated, ...recorded], trades, timeZone), note };
}
function holdingFacts(item: WealthItem, chart: PositionChart, portfolioTotalMinor: bigint | null, trades: HoldingTrade[], format: Format) {
  const currency = item.currency_code, money = (minor: bigint) => format.money(minor, currency);
  const value = BigInt(item.amount_minor), cost = item.cost_basis_minor === null ? null : BigInt(item.cost_basis_minor);
  const shares = item.quantity_text ? scaled(item.quantity_text) : 0n;
  const yearPrices = chart.periods.find(period => period.timeframe === "one_year" && period.currency === currency)?.points.map(point => BigInt(toMinor(point.price, currency))) ?? [];
  const firstBuy = trades.find(trade => trade.side === "BUY");
  const bought = trades.filter(trade => trade.side === "BUY").length;
  const facts: HoldingView["facts"] = [];
  if (item.unit_price_text) facts.push({ label: "Price", value: money(BigInt(toMinor(item.unit_price_text, currency))) });
  if (item.quantity_text) facts.push({ label: "Shares", value: item.quantity_text });
  if (cost !== null && shares > 0n) facts.push({ label: "Average price paid", value: money((cost * SCALE * 2n + shares) / (shares * 2n)) });
  if (cost !== null) {
    const gain = value - cost;
    facts.push({ label: "Paid", value: money(cost) });
    facts.push({ label: "Gain", direction: directionOf(gain), value: [`${gain > 0n ? "+" : ""}${money(gain)}`, percentText(gain, cost)].filter(Boolean).join(" · ") });
  }
  const weight = portfolioTotalMinor === null ? null : percentText(value, portfolioTotalMinor);
  if (weight) facts.push({ label: "Of your portfolio", value: weight.replace("+", "") });
  if (yearPrices.length) facts.push({ label: "Price this year", value: `${money(yearPrices.reduce((a, b) => b < a ? b : a))} – ${money(yearPrices.reduce((a, b) => b > a ? b : a))}` });
  if (firstBuy) facts.push({ label: "First buy", value: format.date(firstBuy.at) });
  if (trades.length) facts.push({ label: "Trades", value: `${bought} buy · ${trades.length - bought} sell` });
  facts.push({ label: "Valued", value: format.date(item.as_of) });
  return facts;
}
function periodMoves(chart: PositionChart, format: Format): HoldingView["periods"] {
  return chart.periods.flatMap(period => {
    const first = period.points[0], last = period.points.at(-1);
    if (!first || !last) return [];
    const then = BigInt(toMinor(first.price, period.currency)), now = BigInt(toMinor(last.price, period.currency));
    return [{ label: PERIOD_NAMES[period.timeframe], from: format.date(first.at), then: format.money(then, period.currency), now: format.money(now, period.currency), change: delta(then, now, period.currency, format.money) }];
  });
}
export function holdingView({ item, isin, events, chart, portfolioTotalMinor, timeZone, format }: {
  item: WealthItem; isin: string | null; events: HoldingEvents; chart: PositionChart; portfolioTotalMinor: bigint | null; timeZone: string; format: Format;
}): HoldingView {
  const currency = item.currency_code;
  const trades = [...chart.trades].sort(byTime);
  const { entries, note } = holdingEntries({ item, events, chart, timeZone });
  return {
    name: item.name, isin,
    facts: holdingFacts(item, chart, portfolioTotalMinor, trades, format),
    history: valueHistoryView(entries, currency, format),
    historyNote: note,
    periods: periodMoves(chart, format),
    prices: positionChartView(chart, format),
    trades: trades.reverse().map(trade => ({
      when: format.dateTime(trade.at), side: trade.side === "BUY" ? "Bought" : "Sold", quantity: trade.quantity,
      price: trade.price ? format.money(toMinor(trade.price, currency), currency) : null,
      amount: trade.price ? format.money(holdingValue(trade.quantity, trade.price, currency), currency) : null,
    })),
  };
}

type Direction = "up" | "down" | "flat";
export type Delta = { amount: string; percent: string | null; direction: Direction };
type Money = (minor: bigint | string, currency: string) => string;
const directionOf = (minor: bigint): Direction => minor > 0n ? "up" : minor < 0n ? "down" : "flat";
function percentText(part: bigint, whole: bigint): string | null {
  if (whole <= 0n) return null;
  const basisPoints = part * 10000n / whole, size = absMinor(basisPoints);
  return `${basisPoints > 0n ? "+" : basisPoints < 0n ? "-" : ""}${size / 100n}.${(size % 100n).toString().padStart(2, "0")}%`;
}
export function delta(from: bigint, to: bigint, currency: string, money: Money): Delta {
  const moved = to - from;
  return { amount: `${moved > 0n ? "+" : ""}${money(moved, currency)}`, percent: percentText(moved, from), direction: directionOf(moved) };
}

const CHART_PERIODS = [["one_day", "1D"], ["seven_days", "1W"], ["one_month", "1M"], ["one_year", "1Y"], ["max", "Max"]] as const;
type ChartTimeframe = (typeof CHART_PERIODS)[number][0];
type ChartPoint = { at: string; price: string };
export type ChartRow = { isin: string; timeframe: ChartTimeframe; currency_code: string; points: ChartPoint[]; fetched_at: string };
export type TradeRow = { provider_id: string; isin: string; side: "BUY" | "SELL"; occurred_at: string; quantity_text: string };
export type PositionChart = { periods: { timeframe: ChartTimeframe; label: string; currency: string; points: ChartPoint[]; fetchedAt: string }[]; trades: { id?: string; at: string; side: "BUY" | "SELL"; quantity: string; price?: string | null }[] };
const MAX_POINTS = 240, CONCURRENCY = 4;
const decimal = z.union([z.number().finite(), z.string().regex(/^-?\d+(\.\d+)?$/)]);
const decimalString = /^[0-9]+(\.[0-9]+)?$/;
const text = (value: number | string) => typeof value === "number" ? decimalText(value) : value.replace(/^-/, "");
const chartSchema = z.object({ currency: z.string().regex(/^[A-Z]{3}$/), dataPoints: z.array(z.object({ midPrice: decimal.nullish(), timestampUtc: z.string() })).default([]) });
const storedPoints = z.array(z.object({ at: z.string(), price: z.string().regex(decimalString) }));
const listSchema = z.object({ transactions: z.array(z.object({ id: z.string().min(1), status: z.string(), isCancellation: z.boolean().nullish(), lastEventAt: z.string(),
  security: z.object({ isin: z.string(), side: z.string().nullish(), quantity: decimal.nullish() }).nullish() })).default([]) });
export function thinned<T>(points: T[], limit = MAX_POINTS): T[] {
  if (points.length <= limit) return points;
  return Array.from({ length: limit }, (_, index) => points[Math.round(index * (points.length - 1) / (limit - 1))]);
}
async function readChart(mcp: Pick<ScalableMcp, "callTool">, isin: string, timeframe: ChartTimeframe, fetchedAt: string): Promise<ChartRow | null> {
  const chart = chartSchema.parse(await mcp.callTool("get_security_chart", { isin, timeframe }));
  const points = new Map(chart.dataPoints.flatMap(point => point.midPrice != null && Number(point.midPrice) > 0 && !Number.isNaN(Date.parse(point.timestampUtc))
    ? [[new Date(point.timestampUtc).toISOString(), text(point.midPrice)] as const] : []));
  if (!points.size) return null;
  return { isin, timeframe, currency_code: chart.currency, fetched_at: fetchedAt,
    points: thinned([...points].sort(([a], [b]) => Date.parse(a) - Date.parse(b)).map(([at, price]) => ({ at, price }))) };
}
export async function readCharts(mcp: Pick<ScalableMcp, "callTool">, isins: string[], fetchedAt: string) {
  const jobs = isins.flatMap(isin => CHART_PERIODS.map(([timeframe]) => ({ isin, timeframe })));
  const rows: ChartRow[] = [];
  let failed = 0, next = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      try { const row = await readChart(mcp, job.isin, job.timeframe, fetchedAt); if (row) rows.push(row); } catch { failed++; }
    }
  }));
  return { rows, failed };
}
export function tradeRows(reply: unknown): TradeRow[] {
  return listSchema.parse(reply).transactions.flatMap(row => {
    const side = row.security?.side?.toUpperCase(), quantity = row.security?.quantity == null ? null : text(row.security.quantity);
    if (row.status !== "SETTLED" || row.isCancellation || (side !== "BUY" && side !== "SELL") || !quantity || !decimalString.test(quantity) || Number(quantity) <= 0) return [];
    return [{ provider_id: row.id, isin: row.security!.isin, side, occurred_at: row.lastEventAt, quantity_text: quantity }];
  });
}
export function historyTradeRows(rows: HistoryRow[]): TradeRow[] {
  return rows.flatMap(row => {
    const quantity = row.kind === "security" ? row.quantity?.replace(/^-/, "") : undefined;
    return row.kind === "security" && (row.side === "BUY" || row.side === "SELL") && quantity && decimalString.test(quantity) && Number(quantity) > 0
      ? [{ provider_id: row.id, isin: row.isin, side: row.side, occurred_at: row.at, quantity_text: quantity }] : [];
  });
}
export async function saveCharts(connectionId: string, saved: { charts: ChartRow[]; trades: TradeRow[]; held: string[] | null }) {
  const { error } = await serviceDb().rpc("save_scalable_charts", { p_connection_id: connectionId, p_charts: saved.charts, p_trades: saved.trades, p_held: saved.held });
  if (error) throw new Error(error.message);
}
export async function removeCharts(workspaceId: string) {
  const { error } = await serviceDb().rpc("remove_scalable_charts", { p_workspace_id: workspaceId });
  if (error) throw new Error(error.message);
}
export async function chartedIsins(db: SupabaseClient, workspaceId: string) {
  const { data, error } = await db.from("scalable_security_charts").select("isin").eq("workspace_id", workspaceId);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map(row => row.isin as string));
}
async function loadPositionChart(db: SupabaseClient, workspaceId: string, isin: string): Promise<PositionChart> {
  const [charts, trades] = await Promise.all([
    db.from("scalable_security_charts").select("timeframe, currency_code, points, fetched_at").eq("workspace_id", workspaceId).eq("isin", isin),
    db.from("scalable_security_trades").select("provider_id, side, occurred_at, quantity_text").eq("workspace_id", workspaceId).eq("isin", isin).order("occurred_at"),
  ]);
  for (const result of [charts, trades]) if (result.error) throw new Error(result.error.message);
  return {
    periods: CHART_PERIODS.flatMap(([timeframe, label]) => {
      const row = (charts.data ?? []).find(entry => entry.timeframe === timeframe);
      const points = row ? storedPoints.safeParse(row.points) : null;
      return row && points?.success && points.data.length ? [{ timeframe, label, currency: row.currency_code as string, points: points.data, fetchedAt: row.fetched_at as string }] : [];
    }),
    trades: (trades.data ?? []).map(row => ({ id: row.provider_id as string, at: row.occurred_at as string, side: row.side as "BUY" | "SELL", quantity: row.quantity_text as string })),
  };
}

type ChartFormat = { money: (minor: bigint | string, currency: string) => string; dateTime: (value: string) => string };
export type PositionChartView = { key: string; label: string; asOf: string; change: { text: string; direction: "up" | "down" | "flat" } | null;
  points: { date: string; label: string; amount: string; y: number }[]; markers: { index: number; side: "BUY" | "SELL"; label: string }[] }[];
export function positionChartView(chart: PositionChart, format: ChartFormat): PositionChartView {
  return chart.periods.map(period => {
    const points = period.points.map(point => ({ date: point.at, label: format.dateTime(point.at), amount: format.money(toMinor(point.price, period.currency), period.currency), y: Number(point.price) }));
    const times = period.points.map(point => Date.parse(point.at)), first = times[0], last = times.at(-1)!;
    const markers = chart.trades.flatMap(trade => {
      const at = Date.parse(trade.at);
      if (at < first || at > last) return [];
      const index = times.reduce((best, time, candidate) => Math.abs(time - at) < Math.abs(times[best] - at) ? candidate : best, 0);
      return [{ index, side: trade.side, label: `${trade.side === "BUY" ? "Bought" : "Sold"} ${trade.quantity} on ${format.dateTime(trade.at)}` }];
    });
    const start = BigInt(toMinor(period.points[0].price, period.currency)), end = BigInt(toMinor(period.points.at(-1)!.price, period.currency));
    const moved = delta(start, end, period.currency, format.money);
    const change = moved.percent === null ? null : { direction: moved.direction, text: `${moved.amount} (${moved.percent})` };
    return { key: period.timeframe, label: period.label, asOf: format.dateTime(period.fetchedAt), change, points, markers };
  });
}
