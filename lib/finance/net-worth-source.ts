import type { ReadonlyDb, Db } from "@/lib/database";
import { allPages } from "@/lib/all-pages";
import { archiveDates, currentNetWorth, dayRange, firstSyncedOn, loadScalableHistory, loadWealthEvents, monthEndBefore, netWorth, netWorthSeries, valuationHistory, type NetWorthPoint } from "./net-worth";
import { loadBalanceEvidence, resolveBalances, loadRates, type BalanceSnapshot, type BalanceTransaction } from "./balances";
import { calendarDate, daysBefore, daysBetween } from "./calendar";
import { z } from "zod";
import { describeMissingInputs, formatMoney } from "./format";
import { rateBook, type RateBook } from "./fx";
import { parseIouName, loadSharedPeopleMovements } from "./shared-expenses";
import { loadTransferLegs } from "./own-transfers";
import { loadWealthItems, wealthEvidence } from "./wealth";
import { absMinor } from "./minor";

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

export type Discrepancy = { key: string; kind: "bank_balance" | "broker_parts" | "history_boundary" | "import" | "repayment"; title: string; detail: string; href: string; repaymentId?: string };
export const BOOKED_BALANCE_TYPES = new Set(["CLBD", "ITBD"]);
const BROKER_TOLERANCE_MINOR = 100n;
export function bankBalanceFindings(accounts: { id: string; name: string; currency_code: string }[], snapshots: BalanceSnapshot[], ledger: BalanceTransaction[], timeZone: string, locale?: string): Discrepancy[] {
  const findings: Discrepancy[] = [];
  for (const account of accounts) {
    const closing = new Map<string, { type: string; row: BalanceSnapshot }>();
    for (const row of snapshots) {
      const type = row.balance_type;
      if (row.account_id !== account.id || row.undone_at || !type || !BOOKED_BALANCE_TYPES.has(type) || (row.boundary_kind ?? "date_only") !== "date_only") continue;
      if (calendarDate(new Date(Date.parse(row.as_of) - 1).toISOString(), timeZone) === calendarDate(row.as_of, timeZone)) continue;
      const key = `${type}:${calendarDate(row.as_of, timeZone)}`, prior = closing.get(key);
      if (!prior || (row.created_at ?? "") > (prior.row.created_at ?? "")) closing.set(key, { type, row });
    }
    const byType = new Map<string, BalanceSnapshot[]>();
    for (const { type, row } of closing.values()) byType.set(type, [...(byType.get(type) ?? []), row]);
    for (const rows of byType.values()) {
      rows.sort((a, b) => Date.parse(a.as_of) - Date.parse(b.as_of));
      for (let index = 1; index < rows.length; index++) {
        const before = rows[index - 1], after = rows[index];
        if (!before || !after) continue;
        const from = calendarDate(before.as_of, timeZone), to = calendarDate(after.as_of, timeZone);
        const moved = ledger.reduce((sum, row) => {
          if (row.account_id !== account.id || row.status !== "posted" || row.currency_code !== after.currency_code) return sum;
          const day = row.posted_at ? calendarDate(row.posted_at, timeZone) : row.posted_on;
          return day > from && day <= to ? sum + BigInt(row.amount_minor) : sum;
        }, 0n);
        const expected = BigInt(before.amount_minor) + moved, stated = BigInt(after.amount_minor);
        if (expected === stated) continue;
        const money = (amount: bigint) => formatMoney(amount, after.currency_code, locale);
        findings.push({ key: `bank:${account.id}:${from}:${to}`, kind: "bank_balance", href: "/money/accounts",
          title: `${account.name} doesn't add up between ${from} and ${to}`,
          detail: `The bank said ${money(BigInt(before.amount_minor))} and then ${money(stated)}, but the postings between them make ${money(expected)}, ${money(absMinor(stated - expected))} ${stated > expected ? "less" : "more"} than it stated. A row still waiting in review, or one the bank never sent, can explain this.` });
      }
    }
  }
  return findings;
}
export function brokerFindings(portfolio: { currency: string; totalMinor: string; differenceMinor?: string; unsupported?: string[] } | null, locale?: string): Discrepancy[] {
  if (!portfolio) return [];
  const findings: Discrepancy[] = [];
  const difference = BigInt(portfolio.differenceMinor ?? "0");
  if (absMinor(difference) > BROKER_TOLERANCE_MINOR) findings.push({ key: "broker:parts", kind: "broker_parts", href: "/money/wealth#scalable-heading",
    title: "Scalable's parts don't add up to its total",
    detail: `Holdings, crypto and cash come to ${formatMoney(absMinor(difference), portfolio.currency, locale)} ${difference > 0n ? "less" : "more"} than Scalable's total of ${formatMoney(portfolio.totalMinor, portfolio.currency, locale)}. Net worth counts the parts.` });
  for (const item of portfolio.unsupported ?? []) findings.push({ key: `broker:unsupported:${item}`, kind: "broker_parts", href: "/money/wealth#scalable-heading", title: "Scalable reports something Moneo can't count", detail: item });
  return findings;
}
export function historyBoundaryFindings(lastCalculated: { on_date: string; currency_code: string; total_minor: string } | null, firstReal: { date: string; minor: bigint } | null, movedOnBoundaryMinor = 0n, locale?: string): Discrepancy[] {
  if (!lastCalculated || !firstReal) return [];
  const expected = BigInt(lastCalculated.total_minor) + movedOnBoundaryMinor, gap = absMinor(firstReal.minor - expected);
  const allowed = absMinor(firstReal.minor) / 10n > 2000n ? absMinor(firstReal.minor) / 10n : 2000n;
  if (gap <= allowed) return [];
  return [{ key: `history:${lastCalculated.on_date}`, kind: "history_boundary", href: "/money/wealth#scalable-heading", title: "Calculated Scalable history doesn't meet the first real value",
    detail: `The last calculated day, ${lastCalculated.on_date}, comes to ${formatMoney(expected, lastCalculated.currency_code, locale)}, and the first real value, ${firstReal.date}, is ${formatMoney(firstReal.minor, lastCalculated.currency_code, locale)}.` }];
}
export function importFindings(imports: { id: string; filename: string; status: string; created_at: string; mapping?: { accountName?: string | null } | null }[]): Discrepancy[] {
  return imports.filter(row => row.status === "failed" && !imports.some(other => other.status === "completed" && other.created_at > row.created_at && other.mapping?.accountName && other.mapping.accountName === row.mapping?.accountName))
    .map(row => ({ key: `import:${row.id}`, kind: "import", href: "/import", title: `${row.filename} didn't finish importing`, detail: "Its rows aren't in your numbers. The next sync retries a bank import; a file can be imported again." }));
}
export type RepaymentLink = { id: string; transaction_id: string | null; applied_minor: string; currency_code: string; transaction_amount_minor: string; transaction_posted_on: string; undone_at?: string | null };
export function repaymentFindings(links: RepaymentLink[], ledger: BalanceTransaction[], locale?: string): Discrepancy[] {
  const rows = new Map(ledger.map(row => [row.id, row]));
  return links.flatMap(link => {
    if (link.undone_at) return [];
    const row = link.transaction_id ? rows.get(link.transaction_id) : undefined;
    if (row && row.status === "posted" && row.currency_code === link.currency_code && BigInt(row.canonical_amount_minor ?? row.amount_minor) === BigInt(link.transaction_amount_minor) && row.posted_on === link.transaction_posted_on) return [];
    return [{ key: `repayment:${link.id}`, kind: "repayment" as const, href: "/money/wealth#wealth-history", repaymentId: row?.status === "posted" ? link.id : undefined,
      title: "The bank changed a payment you counted as a loan repayment",
      detail: `It repaid ${formatMoney(link.applied_minor, link.currency_code, locale)}. ${row?.status === "posted" ? "If it still stands, keep it; otherwise undo it in the Wealth history." : "That payment is gone, so undo the repayment in the Wealth history."}` }];
  });
}
export async function loadRepaymentLinks(db: Db, workspaceId: string): Promise<RepaymentLink[]> {
  const { data, error } = await db.from("iou_repayments").select("id, transaction_id, applied_minor::text, currency_code, transaction_amount_minor::text, transaction_posted_on, undone_at").eq("workspace_id", workspaceId).is("undone_at", null).limit(2000);
  if (error) throw new Error(error.message);
  return data ?? [];
}
export type FindingsInput = {
  accounts: { id: string; name: string; currency_code: string }[]; snapshots: BalanceSnapshot[]; ledger: BalanceTransaction[]; timeZone: string; locale?: string;
  portfolio: Parameters<typeof brokerFindings>[0];
  lastCalculated: Parameters<typeof historyBoundaryFindings>[0]; firstReal: Parameters<typeof historyBoundaryFindings>[1]; movedOnBoundaryMinor?: bigint;
  imports: Parameters<typeof importFindings>[0]; repayments?: RepaymentLink[];
};
export const netWorthFindings = (input: FindingsInput): Discrepancy[] => [
  ...bankBalanceFindings(input.accounts, input.snapshots, input.ledger, input.timeZone, input.locale),
  ...brokerFindings(input.portfolio, input.locale),
  ...historyBoundaryFindings(input.lastCalculated, input.firstReal, input.movedOnBoundaryMinor, input.locale),
  ...importFindings(input.imports),
  ...repaymentFindings(input.repayments ?? [], input.ledger, input.locale),
];
const importAccountName = z.object({ accountName: z.string().nullish() }).nullable().catch(null);
export async function loadImportStates(db: Db, workspaceId: string) {
  const { data, error } = await db.from("imports").select("id, filename, status, created_at, mapping").eq("workspace_id", workspaceId).in("status", ["failed", "completed"]).order("created_at", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []).map(row => ({ ...row, mapping: importAccountName.parse(row.mapping) }));
}
export function checksNotice(findings: { title: string }[]) {
  const [only] = findings;
  if (!only) return null;
  return findings.length === 1 ? only.title : `${findings.length} things in your numbers don't add up.`;
}

const TRANSIT_MATCH_DAYS = 3;
const FOREVER = "9999-12-31";
export type BrokerTransfer = { provider_id: string; type: string; amount_minor: string; currency_code: string; on_date: string; occurred_at: string; status: string; is_cancellation?: boolean; returns_provider_id: string | null; description?: string | null };
export type BankLeg = { id: string; accountId: string; amountMinor: bigint; currencyCode: string; postedOn: string; transferId: string | null; provesBroker: boolean; ownAccount: boolean; text?: string };
export type TransitWindow = { from: string; to: string; amountMinor: bigint; currencyCode: string; kind: "returned" | "matched" | "linked"; broker: boolean; accounts: string[]; key: string };
export type UnresolvedTransfer = { key: string; side: "broker" | "bank"; date: string; amountMinor: bigint; currencyCode: string; reason: "missing" | "ambiguous"; label: string };
const settled = (transfer: BrokerTransfer) => transfer.status === "SETTLED" && !transfer.is_cancellation;
function window(first: { date: string; signed: bigint }, second: { date: string }, amount: bigint, rest: Omit<TransitWindow, "from" | "to" | "amountMinor">): TransitWindow | null {
  if (first.date === second.date) return null;
  const [early, late] = first.date < second.date ? [first, second] : [second as typeof first, first];
  const sign = (first.date < second.date ? first.signed : -first.signed) > 0n ? -1n : 1n;
  return { from: early.date, to: late.date, amountMinor: sign * amount, ...rest };
}
export function brokerShownOn(transfer: Pick<BrokerTransfer, "on_date" | "occurred_at">, firstReal: string | null, reads: { as_of: string; created_at: string }[]) {
  if (firstReal && transfer.on_date < firstReal) return transfer.on_date;
  const occurred = Date.parse(transfer.occurred_at);
  return reads.filter(read => read.as_of >= transfer.on_date && Date.parse(read.created_at) >= occurred).map(read => read.as_of).sort()[0] ?? null;
}
export function matchTransfers({ transfers, legs, firstReal, reads, complete, coveredFrom }: {
  transfers: BrokerTransfer[]; legs: BankLeg[]; firstReal: string | null; reads: { as_of: string; created_at: string }[];
  complete: boolean;
  coveredFrom: string | null;
}) {
  const live = transfers.filter(settled);
  const shown = (transfer: BrokerTransfer) => brokerShownOn(transfer, firstReal, reads) ?? FOREVER;
  const windows: TransitWindow[] = [], unresolved: UnresolvedTransfer[] = [];
  const byId = new Map(live.map(transfer => [transfer.provider_id, transfer]));

  const returned = new Set<string>();
  for (const back of live) {
    const out = back.returns_provider_id ? byId.get(back.returns_provider_id) : undefined;
    if (!out) continue;
    returned.add(back.provider_id); returned.add(out.provider_id);
    const made = window({ date: shown(out), signed: BigInt(out.amount_minor) }, { date: shown(back) }, absMinor(BigInt(out.amount_minor)), { currencyCode: out.currency_code, kind: "returned", broker: true, accounts: [], key: `returned:${out.provider_id}` });
    if (made) windows.push(made);
  }

  const open = live.filter(transfer => !returned.has(transfer.provider_id));
  const reference = (leg: BankLeg, transfer: BrokerTransfer) => { const note = transfer.description?.replace(/\s+/g, " ").trim().toLowerCase(); return !!note && note.length >= 8 && !!leg.text && leg.text.replace(/\s+/g, " ").toLowerCase().includes(note); };
  const fits = (leg: BankLeg, transfer: BrokerTransfer) => leg.amountMinor === -BigInt(transfer.amount_minor) && leg.currencyCode === transfer.currency_code && daysBetween(leg.postedOn, transfer.on_date) <= TRANSIT_MATCH_DAYS && (leg.provesBroker || reference(leg, transfer));
  const unlinked = legs.filter(leg => !leg.transferId);
  const paired = new Set<string>(), seenBroker = new Set<string>();
  const legsFor = (transfer: BrokerTransfer) => unlinked.filter(leg => fits(leg, transfer));
  const transfersFor = (leg: BankLeg) => open.filter(transfer => fits(leg, transfer));
  const ambiguous = (transfer: BrokerTransfer) => legsFor(transfer).length > 1 || legsFor(transfer).some(leg => transfersFor(leg).length > 1);
  for (const transfer of open) {
    const [leg] = legsFor(transfer);
    if (ambiguous(transfer) || !leg) continue;
    paired.add(leg.id); seenBroker.add(transfer.provider_id);
    const made = window({ date: shown(transfer), signed: BigInt(transfer.amount_minor) }, { date: leg.postedOn }, absMinor(leg.amountMinor), { currencyCode: leg.currencyCode, kind: "matched", broker: true, accounts: [leg.accountId], key: `matched:${transfer.provider_id}` });
    if (made) windows.push(made);
  }

  for (const transfer of open) {
    if (seenBroker.has(transfer.provider_id) || (coveredFrom && daysBetween(transfer.on_date, coveredFrom) > TRANSIT_MATCH_DAYS && transfer.on_date < coveredFrom)) continue;
    unresolved.push({ key: `broker:${transfer.provider_id}`, side: "broker", date: transfer.on_date, amountMinor: BigInt(transfer.amount_minor), currencyCode: transfer.currency_code, reason: ambiguous(transfer) ? "ambiguous" : "missing",
      label: `Scalable ${transfer.type === "DEPOSIT" ? "deposit" : "withdrawal"}` });
  }
  for (const back of live) if (back.returns_provider_id && !byId.has(back.returns_provider_id))
    unresolved.push({ key: `broker:${back.provider_id}`, side: "broker", date: back.on_date, amountMinor: BigInt(back.amount_minor), currencyCode: back.currency_code, reason: "missing", label: "Scalable returned withdrawal" });
  if (complete) for (const leg of unlinked) {
    if (paired.has(leg.id) || (!leg.provesBroker && !leg.ownAccount)) continue;
    unresolved.push({ key: `bank:${leg.id}`, side: "bank", date: leg.postedOn, amountMinor: leg.amountMinor, currencyCode: leg.currencyCode, reason: transfersFor(leg).some(ambiguous) ? "ambiguous" : "missing", label: leg.text?.slice(0, 80) ?? "Own transfer" });
  }

  const legById = new Map(legs.map(leg => [leg.id, leg]));
  for (const leg of legs) {
    const other = leg.transferId ? legById.get(leg.transferId) : undefined;
    if (!other || leg.id > other.id || leg.currencyCode !== other.currencyCode || (leg.amountMinor < 0n) === (other.amountMinor < 0n)) continue;
    const amount = absMinor(leg.amountMinor) < absMinor(other.amountMinor) ? absMinor(leg.amountMinor) : absMinor(other.amountMinor);
    const made = window({ date: leg.postedOn, signed: leg.amountMinor }, { date: other.postedOn }, amount, { currencyCode: leg.currencyCode, kind: "linked", broker: false, accounts: [leg.accountId, other.accountId], key: `linked:${leg.id}` });
    if (made) windows.push(made);
  }
  return { windows, unresolved: unresolved.sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key)) };
}
export function transitOn(windows: TransitWindow[], date: string, shows: (window: TransitWindow) => boolean = () => true) {
  const total = new Map<string, bigint>();
  for (const item of windows) if (item.from <= date && date < item.to && shows(item)) total.set(item.currencyCode, (total.get(item.currencyCode) ?? 0n) + item.amountMinor);
  return total;
}
