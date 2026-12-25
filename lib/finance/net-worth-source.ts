import type { ReadonlyDb } from "@/lib/database";
import { allPages } from "@/lib/all-pages";
import { archiveDates, currentNetWorth, dayRange, firstSyncedOn, loadScalableHistory, loadWealthEvents, monthEndBefore, netWorth, netWorthSeries, valuationHistory, type NetWorthPoint } from "@/lib/finance/net-worth";
import { loadBalanceEvidence, resolveBalances } from "./balances";
import { calendarDate, daysBefore } from "./calendar";
import { z } from "zod";
import { describeMissingInputs, formatMoney } from "./format";
import { rateBook, type RateBook } from "./fx";
import { loadRates } from "./rates";
import { parseIouName } from "./iou";
import { loadTransferLegs } from "./own-transfers";
import { brokerShownOn, matchTransfers, transitOn, type BrokerTransfer } from "./transit";
import { loadWealthItems, wealthEvidence } from "./wealth";
import { loadSharedPeopleMovements } from "./shared-expenses";

type Workspace = { id: string; timezone: string };

async function loadScalableTransfers(db: ReadonlyDb, workspaceId: string) {
  const [rows, connections] = await Promise.all([
    allPages<BrokerTransfer>((from, to) => db.from("scalable_transfers").select("provider_id, type, amount_minor::text, currency_code, occurred_at, on_date, status, is_cancellation, returns_provider_id, description").eq("workspace_id", workspaceId).order("provider_id").range(from, to) as never),
    db.from("scalable_connections").select("transfers_backfilled_at").eq("workspace_id", workspaceId).not("transfers_backfilled_at", "is", null).limit(1),
  ]);
  if (connections.error) throw new Error(connections.error.message);
  return { rows, complete: (connections.data ?? []).length > 0 };
}

export async function loadNetWorthEvidence(db: ReadonlyDb, workspace: Workspace, given: { balances?: PromiseLike<Awaited<ReturnType<typeof loadBalanceEvidence>>>; items?: PromiseLike<Awaited<ReturnType<typeof loadWealthItems>>>; events?: PromiseLike<Awaited<ReturnType<typeof loadWealthEvents>>>; people?: PromiseLike<Awaited<ReturnType<typeof loadSharedPeopleMovements>>> } = {}) {
  const [balances, items, events, scalable, transfers, legs, people] = await Promise.all([
    given.balances ?? loadBalanceEvidence(db, workspace.id, new Date().toISOString()), given.items ?? loadWealthItems(db, workspace.id, true), given.events ?? loadWealthEvents(db, workspace.id),
    loadScalableHistory(db, workspace.id), loadScalableTransfers(db, workspace.id), loadTransferLegs(db, workspace.id), given.people ?? loadSharedPeopleMovements(db, workspace.id),
  ]);
  return { timeZone: workspace.timezone, balances, items, events, scalable, transfers, legs, people };
}
export type NetWorthEvidence = Awaited<ReturnType<typeof loadNetWorthEvidence>>;

export function netWorthModel(evidence: NetWorthEvidence) {
  const { balances, items, events, scalable, transfers, legs, timeZone, people } = evidence;
  const peopleMovements = people.map(movement => ({ currencyCode: movement.currencyCode, postedOn: movement.postedOn, deltaMinor: BigInt(movement.deltaMinor) }));
  const today = calendarDate(balances.asOf, timeZone);
  const valuations = valuationHistory(events, items, timeZone);
  const firstReal = firstSyncedOn(valuations, scalable.knownIds);
  const reads = valuations.filter(row => scalable.knownIds.has(row.item_id) && row.created_at < "9999");
  const firstPosted = new Map<string, string>();
  for (const row of balances.ledger) {
    if (row.status !== "posted") continue;
    const earliest = firstPosted.get(row.account_id);
    if (earliest === undefined || row.posted_on < earliest) firstPosted.set(row.account_id, row.posted_on);
  }
  const coveredFrom = [...firstPosted.values()].reduce<string | null>((latest, date) => latest === null || date > latest ? date : latest, null);
  const { windows, unresolved } = matchTransfers({ transfers: transfers.rows, legs, firstReal, reads, complete: transfers.complete, coveredFrom });
  const accounts = resolveBalances(balances.accounts, balances.snapshots, balances.ledger, balances.asOf, timeZone).filter(account => !account.archived_at);
  const active = items.filter(item => !item.removed_at);
  const kinds = new Map(items.map(item => [item.id, item.kind]));
  const dated = wealthEvidence(active, today);
  const calculated = { rows: scalable.rows, before: firstReal };
  const now = currentNetWorth(today, accounts, dated.included.map(valuation => ({ ...valuation, debt: kinds.get(valuation.id) === "debt" })), transitOn(windows, today), peopleMovements);
  const pointCache = new Map<string, NetWorthPoint>([[today, now]]);
  const points = (dates: string[]): NetWorthPoint[] => {
    const missing = [...new Set(dates.filter(date => !pointCache.has(date)))];
    if (missing.length) {
      for (const point of netWorthSeries({ dates: missing, timeZone, accountIds: new Set(balances.accounts.map(account => account.id)), archivedOn: archiveDates(balances.accounts, timeZone),
        snapshots: balances.snapshots, ledger: balances.ledger, valuations, calculated, transit: windows, people: peopleMovements })) pointCache.set(point.date, point);
    }
    return [...dates].sort((a, b) => a.localeCompare(b)).flatMap(date => { const point = pointCache.get(date); return point ? [point] : []; });
  };
  const movedOnBoundaryMinor = transfers.rows.filter(row => row.on_date === firstReal && row.status === "SETTLED" && !row.is_cancellation).reduce((sum, row) => sum + BigInt(row.amount_minor), 0n);

  const splitIn = (currency: string, base: string, basePoint: NetWorthPoint, accountPoints: NetWorthPoint[]) => {
    const isLoan = (name: string) => parseIouName(name) !== null;
    const portfolioBefore = !!firstReal && firstReal > base && calculated.rows.some(row => row.on_date === base);
    const newCovered = (id: string) => portfolioBefore && scalable.knownIds.has(id);
    const named = new Map(items.map(item => [item.id, item.name]));
    const states = valuations.filter(row => row.currency_code === currency && !row.removed && !isLoan(String((row as { name?: string }).name ?? named.get(row.item_id) ?? "")));
    const valueOn = (date: string, rows: typeof valuations) => {
      const pick = new Map<string, typeof valuations[number]>();
      for (const row of rows) { if (row.as_of > date) continue; const prior = pick.get(row.item_id); if (!prior || row.as_of > prior.as_of || (row.as_of === prior.as_of && row.created_at >= prior.created_at)) pick.set(row.item_id, row); }
      return pick;
    };
    const allStates = valuations.filter(row => row.currency_code === currency && !isLoan(String((row as { name?: string }).name ?? named.get(row.item_id) ?? "")));
    const counted = (date: string) => [...valueOn(date, allStates).values()].filter(row => !row.removed && !row.linked_account_id);
    const investing = (date: string) => counted(date).filter(row => row.kind !== "debt").reduce((sum, row) => sum + BigInt(row.amount_minor), 0n)
      + (firstReal && date < firstReal ? BigInt(calculated.rows.find(row => row.on_date === date && row.currency_code === currency)?.total_minor ?? "0") : 0n);
    let newlyAddedMinor = 0n, newInvestingMinor = 0n;
    for (const row of counted(today)) {
      const first = states.filter(state => state.item_id === row.item_id && !state.linked_account_id).reduce<typeof states[number] | null>((earliest, state) => !earliest || state.as_of < earliest.as_of || (state.as_of === earliest.as_of && state.created_at < earliest.created_at) ? state : earliest, null);
      if (!first || first.as_of <= base || newCovered(row.item_id)) continue;
      newlyAddedMinor += BigInt(first.amount_minor);
      if (row.kind !== "debt") newInvestingMinor += BigInt(first.amount_minor);
    }
    const atBase = basePoint.accountValues ?? new Map<string, bigint>();
    for (const account of balances.accounts) {
      if (account.currency_code !== currency || atBase.has(account.id)) continue;
      const firstValue = accountPoints.map(point => point.accountValues?.get(account.id)).find(value => value !== undefined);
      if (firstValue !== undefined) newlyAddedMinor += firstValue;
      else if (account.archived_at === null || account.archived_at === undefined) { const live = accounts.find(item => item.id === account.id)?.balance.amount_minor; if (live) newlyAddedMinor += BigInt(live); }
    }
    const brokerCounted = !!firstReal && (firstReal <= base || portfolioBefore);
    const movedIntoBroker = !brokerCounted ? 0n : transfers.rows.filter(row => {
      const shown = brokerShownOn(row, firstReal, reads);
      return row.currency_code === currency && row.status === "SETTLED" && !row.is_cancellation && !!shown && shown > base && shown <= today;
    }).reduce((sum, row) => sum + BigInt(row.amount_minor), 0n);
    const investmentsMinor = investing(today) - investing(base) - movedIntoBroker - newInvestingMinor;
    return { newlyAddedMinor, investmentsMinor };
  };
  const monthSplit = (book: RateBook, base = monthEndBefore(today, 0)) => {
    const [basePoint] = points([base]);
    if (!basePoint?.known) return null;
    const before = netWorth(basePoint), currencies = new Set([...before.keys(), ...netWorth(now).keys(), ...valuations.map(row => row.currency_code)]);
    const accountPoints = points(dayRange(base, today).slice(1));
    const splits = [...currencies].map(currency => ({ currency, ...splitIn(currency, base, basePoint, accountPoints) }));
    const newlyAddedMinor = book.total(splits.map(split => [split.currency, split.newlyAddedMinor]), today), investmentsMinor = book.total(splits.map(split => [split.currency, split.investmentsMinor]), today);
    const baseMinor = book.total(before, base), ratesMinor = book.total(before, today) - baseMinor;
    const totalChangeMinor = book.total(netWorth(now), today) - baseMinor, changeMinor = totalChangeMinor - newlyAddedMinor;
    return { base, baseMinor, totalChangeMinor, changeMinor, moneyMinor: changeMinor - investmentsMinor - ratesMinor, investmentsMinor, ratesMinor, newlyAddedMinor };
  };
  return { timeZone, today, now, points, monthSplit, accounts, active, dated, kinds, valuations, firstReal, calculated, windows, unresolved, movedOnBoundaryMinor, people };
}
export type NetWorthModel = ReturnType<typeof netWorthModel>;

export function describeMonthSplit(split: NonNullable<ReturnType<NetWorthModel["monthSplit"]>> | null, money: (minor: bigint) => string) {
  if (!split || (split.changeMinor === 0n && split.newlyAddedMinor === 0n)) return null;
  const signed = (minor: bigint) => `${minor > 0n ? "+" : ""}${money(minor)}`;
  return [`${signed(split.moneyMinor)} money in and out`, `${signed(split.investmentsMinor)} investments`, ...(split.ratesMinor !== 0n ? [`${signed(split.ratesMinor)} exchange rates`] : []), ...(split.newlyAddedMinor !== 0n ? [`${signed(split.newlyAddedMinor)} newly added`] : [])].join(" · ");
}

export function convertedNetWorth(model: NetWorthModel, book: RateBook) {
  const missingInputs: string[] = [];
  const parts = { cash: 0n, assets: 0n, debts: 0n, transit: 0n, people: 0n };
  let totalMinor = 0n, convertedCount = 0;
  const add = (amountMinor: bigint, from: string, name: string, part: keyof typeof parts) => {
    const converted = book.convert(amountMinor, from, model.today);
    if (converted === null) { missingInputs.push(`rate:${from}->${book.currency} for ${name}`); return; }
    totalMinor += converted; convertedCount += 1; parts[part] += converted;
  };
  for (const account of model.accounts) {
    const { balance } = account;
    if (balance.amount_minor === null || balance.as_of === null) { missingInputs.push(`balance:${account.name}`); continue; }
    add(BigInt(balance.amount_minor), balance.currency_code, account.name, "cash");
  }
  missingInputs.push(...model.dated.missingInputs);
  for (const valuation of model.dated.included) add(valuation.amountMinor, valuation.currencyCode, valuation.name, model.kinds.get(valuation.id) === "debt" ? "debts" : "assets");
  for (const [currency, amount] of model.now.transit) add(amount, currency, "Money between your accounts", "transit");
  for (const [currency, amount] of model.now.people) {
    const before = totalMinor;
    add(amount, currency, "Money owed by people", amount > 0n ? "assets" : "debts");
    parts.people += totalMinor - before;
  }
  return { totalMinor, parts, missingInputs, convertedCount };
}

export const currenciesWithoutRate = (missingInputs: string[]) => [...new Set(missingInputs.flatMap(input => /^rate:([A-Z]{3})->/.exec(input)?.[1] ?? []))];

export const netWorthInput = z.object({
  date: z.iso.date().optional().describe("The day to read; defaults to today"),
  days: z.number().int().min(1).max(366).optional().describe("Also return each of the last N days, for a trend or chart"),
}).strict();

type Reader = { supabase: ReadonlyDb; workspace: { id: string; timezone: string; display_currency: string; locale: string } };

export async function readNetWorth({ supabase, workspace }: Reader, input: unknown) {
  const { date, days } = netWorthInput.parse(input);
  const model = netWorthModel(await loadNetWorthEvidence(supabase, workspace));
  const money = (minor: bigint | string, currency = workspace.display_currency) => formatMoney(minor, currency, workspace.locale);
  const on = date ?? model.today;
  if (on > model.today) throw new Error("That date is in the future");
  const trendFrom = daysBefore(model.today, (days ?? 1) - 1), monthBase = monthEndBefore(model.today, 0);
  const book = rateBook(await loadRates(supabase, workspace.id, workspace.display_currency, { from: [on, trendFrom, monthBase].reduce((earliest, day) => day < earliest ? day : earliest), to: model.today }), workspace.display_currency);
  const worthAt = (point: NetWorthPoint) => book.total(netWorth(point), point.date);
  const freshness = { accounts: model.accounts.map(account => ({ name: account.name, balanceAsOf: account.balance.as_of, status: account.balance.status, warnings: account.balance.warnings })),
    valuesNotFromToday: model.dated.outdated.map(row => ({ name: row.name, asOf: row.asOf })) };
  const trend = days ? model.points(dayRange(trendFrom, model.today)).filter(point => point.known)
    .map(point => ({ date: point.date, amountMinor: worthAt(point).toString(), amountFormatted: money(worthAt(point)), ...(point.uncertain.length ? { notProven: point.uncertain } : {}) })) : undefined;
  const unresolvedTransfers = model.unresolved.map(item => ({ date: item.date, label: item.label, amountFormatted: money(item.amountMinor, item.currencyCode), reason: item.reason }));
  const link = "/money/wealth";
  if (on === model.today) {
    const total = convertedNetWorth(model, book);
    const split = model.monthSplit(book);
    const names = new Map(model.active.map(item => [item.id, item.name]));
    return { date: on, currencyCode: workspace.display_currency, amountMinor: total.totalMinor.toString(), amountFormatted: money(total.totalMinor),
      parts: { accountsFormatted: money(total.parts.cash), investmentsAndAssetsFormatted: money(total.parts.assets), debtsFormatted: money(total.parts.debts), ...(total.parts.people ? { peopleNetFormatted: money(total.parts.people) } : {}), ...(total.parts.transit ? { betweenYourAccountsFormatted: money(total.parts.transit) } : {}) },
      leftOut: describeMissingInputs(total.missingInputs, names), freshness, unresolvedTransfers, link,
      ...(split ? { thisMonth: { changeFormatted: money(split.changeMinor), moneyInAndOutFormatted: money(split.moneyMinor), investmentsFormatted: money(split.investmentsMinor), ...(split.ratesMinor ? { exchangeRatesFormatted: money(split.ratesMinor) } : {}), newlyAddedFormatted: money(split.newlyAddedMinor), note: "The change excludes what's newly added this month; the total includes it." } } : {}),
      ...(trend ? { trend } : {}) };
  }
  const [point] = model.points([on]);
  if (!point?.known) return { date: on, known: false, note: "Nothing is on record that far back: the history starts where account data starts.", link, ...(trend ? { trend } : {}) };
  const totals = netWorth(point), missing = new Set<string>(), totalMinor = book.total(totals, on, missing);
  return { date: on, known: true, currencyCode: workspace.display_currency, amountMinor: totalMinor.toString(), amountFormatted: money(totalMinor),
    ...(missing.size ? { leftOut: [...missing].map(currency => `${currency}: no exchange rate`) } : {}),
    includesCurrencies: [...totals].filter(([currency]) => currency !== workspace.display_currency).map(([currency, amount]) => ({ currencyCode: currency, amountFormatted: money(amount, currency) })),
    parts: { accountsFormatted: money(book.total(point.accounts, on)), investmentsAndAssetsFormatted: money(book.total(point.assets, on)), debtsFormatted: money(book.total(point.debts, on)) },
    ...(point.people.size ? { peopleByCurrency: [...point.people].map(([currencyCode, amount]) => ({ currencyCode, amountFormatted: money(amount, currencyCode) })) } : {}),
    ...(model.firstReal && on < model.firstReal ? { calculatedPortfolio: "Scalable's value on this day is calculated from its transactions and past prices." } : {}),
    ...(point.uncertain.length ? { notProven: point.uncertain } : {}), unresolvedTransfers, link, ...(trend ? { trend } : {}) };
}
