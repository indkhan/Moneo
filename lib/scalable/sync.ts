import { serviceDb } from "@/lib/service-db";
import { calendarDate } from "@/lib/finance/calendar";
import { loadWorkspaceSettings } from "@/lib/settings";
import { ScalableError, type ScalableMcp } from "./client";
import { readCharts, saveCharts, tradeRows, cashSchema, holdingsSchema, overviewSchema, scalableWealth, type ScalableExtras, historyTradeRows, type ScalablePortfolio, delta, type Delta } from "./portfolio";
import { investmentsWatchlist, readTransactions, tradingAccess, withScalable, toMinor } from "./server";
import { logError, logInfo } from "@/lib/log";
import { firstSyncedOn, loadWealthEvents, scalableKnownIds, valuationHistory, dayRange, netWorth, netWorthSeries } from "@/lib/finance/net-worth";
import { loadWealthItems } from "@/lib/finance/wealth";
import { calculateHistory, readHistoryInput, type TradeDetails } from "./history";
import { type netWorthModel, type NetWorthEvidence, transitOn } from "@/lib/finance/net-worth-source";
import { z } from "zod";

const optionalExtraIsSkipped = () => undefined;
const RECENT_TRANSACTIONS = 100, ACTIVITY_SHOWN = 8;
export async function syncScalable(connectionId: string, workspaceId: string) {
  const db = serviceDb();
  try {
    const { timezone } = await loadWorkspaceSettings(db, workspaceId);
    const previous = await db.from("scalable_connections").select("portfolio").eq("workspace_id", workspaceId).not("portfolio", "is", null);
    const fetchedAt = new Date().toISOString();
    const { snapshot, extras, access, recent, charts } = await withScalable(connectionId, workspaceId, async mcp => {
      const [holdings, overview, cash, activity, watchlist, access] = await Promise.all([mcp.callTool("get_portfolio_holdings"), mcp.callTool("get_portfolio_overview", { includeYearToDate: true }),
        mcp.callTool("get_portfolio_cash_breakdown"), mcp.callTool("list_portfolio_transactions", { pageSize: RECENT_TRANSACTIONS }).catch(optionalExtraIsSkipped),
        investmentsWatchlist(mcp).catch(optionalExtraIsSkipped), tradingAccess(mcp).catch(optionalExtraIsSkipped)]);
      const held = [...new Set(holdingsSchema.parse(holdings).holdings.filter(holding => holding.position.filled > 0).map(holding => holding.isin))];
      const charts = await readCharts(mcp, held, fetchedAt);
      const shown = (() => { try { return activity === undefined ? undefined : readTransactions(activity).slice(0, ACTIVITY_SHOWN); } catch { return undefined; } })();
      return { access, recent: activity, charts: { ...charts, held }, snapshot: { holdings: holdingsSchema.parse(holdings), overview: overviewSchema.parse(overview), cash: cashSchema.parse(cash) },
        extras: { ...(shown ? { activity: shown.map(({ id, date, status, type, description, shares, amountMinor, currencyCode }) => ({ id, date, status, type, description, shares, amountMinor, currencyCode })) } : {}),
          ...(watchlist ? { watchlist: watchlist.items.slice(0, 12).map(item => ({ isin: item.isin, name: item.name, priceMinor: item.quote?.priceMinor ?? null, currencyCode: item.quote?.currencyCode ?? "EUR", dayPercent: item.dayPercent })) } : {}) } };
    });
    const { items, portfolio } = scalableWealth(snapshot, workspaceId, calendarDate(new Date(), timezone));
    const known = new Set([...(previous.data ?? []).flatMap(row => { const ids = (row.portfolio as ScalableExtras | null); return [...(ids?.knownItemIds ?? []), ...(ids?.itemIds ?? [])]; }), ...items.map(item => item.id)]);
    const { data, error } = await db.rpc("sync_scalable_wealth", { p_connection_id: connectionId, p_items: items, p_portfolio: { ...portfolio, ...extras, knownItemIds: [...known] }, p_fetched_at: fetchedAt });
    if (error) throw new Error(error.message);
    if (recent !== undefined) try { await saveTransfers(connectionId, transferRows(recent, timezone), false); } catch (cause) { logError("sync", "scalable_transfers_were_not_saved", "Scalable transfers were not saved", cause); }
    try {
      if (charts.failed) logError("sync", "scalable_charts_missing_for_requests", `Scalable charts missing for ${charts.failed} requests`);
      await saveCharts(connectionId, { charts: charts.rows, trades: recent === undefined ? [] : tradeRows(recent), held: charts.held });
    } catch (cause) { logError("sync", "scalable_charts_were_not_saved", "Scalable charts were not saved", cause); }
    if (access) {
      const saved = await db.from("scalable_connections").update({ trading_access: access }).eq("id", connectionId);
      if (saved.error) throw new Error(saved.error.message);
    }
    logInfo("sync", "scalable.sync_finish", `Scalable sync updated ${data as number} items`, { connectionId, holdings: items.length }, { workspaceId });
    return { changed: data as number, portfolio };
  } catch (error) {
    logError("sync", "scalable.sync_failed", "Scalable sync failed", { connectionId, error }, { workspaceId });
    if (!(error instanceof ScalableError && error.expired))
      await db.from("scalable_connections").update({ last_error: "The Scalable sync failed. It retries on the next sync." }).eq("id", connectionId);
    throw error;
  }
}

const LOGIN_NEEDED_MS = 600_000;
export async function rebuildScalableHistory(connection: { id: string; workspace_id: string; portfolio: unknown }, timeZone: string, today: string): Promise<"saved" | "failed" | "skipped"> {
  const db = serviceDb();
  const [events, items] = await Promise.all([loadWealthEvents(db, connection.workspace_id), loadWealthItems(db, connection.workspace_id, true)]);
  const before = firstSyncedOn(valuationHistory(events, items, timeZone), scalableKnownIds([connection.portfolio as ScalableExtras | null]));
  if (!before) return "skipped";
  const failed = async (reason: string) => {
    const saved = await db.from("scalable_connections").update({ history_status: "failed", history_checked_on: today, history_error: reason.slice(0, 1000) }).eq("id", connection.id);
    if (saved.error) throw new Error(saved.error.message);
    return "failed" as const;
  };
  try {
    const known = await db.from("scalable_trade_details").select("provider_id, isin, price_text").eq("workspace_id", connection.workspace_id).limit(100000);
    if (known.error) throw new Error(known.error.message);
    const details: TradeDetails = {
      known: new Map((known.data ?? []).map(row => [row.provider_id, { isin: row.isin, price: row.price_text }])),
      remember: async (id, detail) => {
        const remembered = await db.from("scalable_trade_details").upsert({ workspace_id: connection.workspace_id, provider_id: id, isin: detail.isin, price_text: detail.price });
        if (remembered.error) throw new Error(remembered.error.message);
      },
    };
    const input = await withScalable(connection.id, connection.workspace_id, mcp => readHistoryInput(mcp, timeZone, before, details), fetch, LOGIN_NEEDED_MS);
    try { await saveCharts(connection.id, { charts: [], trades: historyTradeRows(input.rows), held: null }); } catch (cause) { logError("sync", "scalable_trades_were_not_saved", "Scalable trades were not saved", cause); }
    const result = calculateHistory(input);
    if (!result.ok) return await failed(result.reason);
    const saved = await db.rpc("replace_scalable_value_history", { p_connection_id: connection.id, p_checked_on: today,
      p_rows: result.days.map(day => ({ on_date: day.date, currency_code: "EUR", securities_minor: day.securitiesMinor.toString(), crypto_minor: day.cryptoMinor.toString(), cash_minor: day.cashMinor.toString(), total_minor: day.totalMinor.toString() })) });
    if (saved.error) throw new Error(saved.error.message);
    return "saved";
  } catch (error) {
    return failed(error instanceof Error ? error.message : "Scalable could not be read");
  }
}

export function scalablePortfolioHistory({ evidence, model, portfolio, today, timeZone }: {
  evidence: NetWorthEvidence; model: ReturnType<typeof netWorthModel>; portfolio: ScalablePortfolio; today: string; timeZone: string;
}) {
  const knownIds = new Set([...(portfolio.knownItemIds ?? []), ...(portfolio.itemIds ?? [])]);
  const returned = model.windows.filter(window => window.kind === "returned");
  const withReturns = (date: string, value: bigint, currency: string) => value + (transitOn(returned, date).get(currency) ?? 0n);
  const valuations = model.valuations.filter(row => knownIds.has(row.item_id));
  const from = valuations.reduce((min, row) => row.as_of < min ? row.as_of : min, today);
  const synced = netWorthSeries({ dates: dayRange(from, today), timeZone, accountIds: new Set(), snapshots: [], valuations })
    .flatMap(point => { const value = netWorth(point).get(portfolio.currency); return value === undefined ? [] : [{ date: point.date, value: withReturns(point.date, value, portfolio.currency) }]; });
  const before = model.calculated.before;
  const calculated = before ? evidence.scalable.rows.filter(row => row.on_date < before && row.currency_code === portfolio.currency) : [];
  return {
    points: [...calculated.map(row => ({ date: row.on_date, value: withReturns(row.on_date, BigInt(row.total_minor), row.currency_code) })), ...synced],
    calculatedBefore: calculated.length ? before : null,
  };
}

type Format = { money: (minor: bigint | string, currency: string) => string; date: (value: string) => string };
export type ValueEntry = { date: string; valueMinor: bigint; priceMinor: bigint | null; shares: string | null; calculated: boolean; trades: { side: "BUY" | "SELL"; quantity: string }[] };
type ValueRow = { date: string; label: string; value: string; change: Delta | null; shares: string | null; price: string | null; priceChange: Delta | null; trades: string | null; calculated: boolean };
export type ValueHistoryView = { points: { date: string; label: string; amount: string; y: number }[]; days: ValueRow[]; months: ValueRow[]; calculatedBefore: string | null };
const DAY_ROWS = 30;
function rows(entries: ValueEntry[], currency: string, format: Format): ValueRow[] {
  return entries.map((entry, index) => {
    const previous = entries[index - 1];
    return {
      date: entry.date, label: format.date(entry.date), value: format.money(entry.valueMinor, currency), shares: entry.shares, calculated: entry.calculated,
      change: previous ? delta(previous.valueMinor, entry.valueMinor, currency, format.money) : null,
      price: entry.priceMinor === null ? null : format.money(entry.priceMinor, currency),
      priceChange: previous && previous.priceMinor !== null && entry.priceMinor !== null ? delta(previous.priceMinor, entry.priceMinor, currency, format.money) : null,
      trades: entry.trades.map(trade => `${trade.side === "BUY" ? "Bought" : "Sold"} ${trade.quantity}`).join(" · ") || null,
    };
  }).reverse();
}
function lastOfEachMonth(entries: ValueEntry[]) {
  const months = new Map<string, ValueEntry>();
  for (const entry of entries) {
    const month = entry.date.slice(0, 7);
    months.set(month, { ...entry, trades: [...months.get(month)?.trades ?? [], ...entry.trades] });
  }
  return [...months.values()];
}
export function valueHistoryView(entries: ValueEntry[], currency: string, format: Format): ValueHistoryView {
  const firstRecorded = entries.find(entry => !entry.calculated);
  return {
    points: entries.map(entry => ({ date: entry.date, label: format.date(entry.date), amount: format.money(entry.valueMinor, currency), y: Number(entry.valueMinor) })),
    days: rows(entries, currency, format).slice(0, DAY_ROWS),
    months: rows(lastOfEachMonth(entries), currency, format),
    calculatedBefore: entries.some(entry => entry.calculated) && firstRecorded ? format.date(firstRecorded.date) : null,
  };
}

const PAGE_SIZE = 100, MAX_PAGES = 1000;
const decimal = z.union([z.number().finite(), z.string().regex(/^-?\d+(\.\d+)?$/)]);
const listSchema = z.object({
  page: z.object({ nextCursor: z.string().nullish() }).optional(),
  transactions: z.array(z.object({ id: z.string().min(1), status: z.string().min(1), currency: z.string().nullish(), isCancellation: z.boolean().nullish(), lastEventAt: z.string(), description: z.string().nullish(),
    cash: z.object({ transactionType: z.string().nullish(), amount: decimal.nullish() }).nullish() })).default([]),
});
export type TransferRow = { provider_id: string; type: "DEPOSIT" | "WITHDRAWAL"; amount_minor: string; currency_code: string; occurred_at: string; on_date: string; status: string; is_cancellation: boolean; description: string | null; returns_provider_id: string | null };
const RETURN = "RETURN-";
export function transferRows(reply: unknown, timeZone: string): TransferRow[] {
  return listSchema.parse(reply).transactions.flatMap(row => {
    const type = row.cash?.transactionType;
    if ((type !== "DEPOSIT" && type !== "WITHDRAWAL") || row.cash?.amount == null) return [];
    const currency = row.currency ?? "EUR", amount = toMinor(row.cash.amount, currency);
    if (amount === "0") return [];
    return [{ provider_id: row.id, type, amount_minor: amount, currency_code: currency, occurred_at: row.lastEventAt, on_date: calendarDate(row.lastEventAt, timeZone), status: row.status,
      is_cancellation: row.isCancellation === true, description: row.description?.slice(0, 500) ?? null, returns_provider_id: row.id.startsWith(RETURN) ? row.id.slice(RETURN.length) : null }];
  });
}
export async function readAllTransfers(mcp: Pick<ScalableMcp, "callTool">, timeZone: string) {
  const rows = new Map<string, TransferRow>();
  let cursor: string | undefined;
  for (let page = 0; ; page++) {
    if (page === MAX_PAGES) throw new Error("Scalable transactions never finished paging");
    const reply = await mcp.callTool("list_portfolio_transactions", { pageSize: PAGE_SIZE, ...(cursor ? { cursor } : {}) });
    for (const row of transferRows(reply, timeZone)) rows.set(row.provider_id, row);
    cursor = listSchema.parse(reply).page?.nextCursor || undefined;
    if (!cursor) return [...rows.values()];
  }
}
async function saveTransfers(connectionId: string, rows: TransferRow[], complete: boolean) {
  const { error } = await serviceDb().rpc("save_scalable_transfers", { p_connection_id: connectionId, p_rows: rows, p_complete: complete });
  if (error) throw new Error(error.message);
}
export async function backfillScalableTransfers(connection: { id: string; workspace_id: string }, timeZone: string) {
  const rows = await withScalable(connection.id, connection.workspace_id, mcp => readAllTransfers(mcp, timeZone));
  await saveTransfers(connection.id, rows, true);
  return rows.length;
}
