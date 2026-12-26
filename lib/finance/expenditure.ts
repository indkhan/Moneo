import { z } from "zod";
import { checkedDayTime, daysBefore } from "./calendar";
import { convertFx, minorDigits, rateBook, type StoredRate, type RateBook } from "./fx";
import type { Db } from "@/lib/database";
import { cache } from "react";
import { loadLoanPayoutIds } from "./shared-expenses";
import { loadRates } from "./balances";
import { allPages } from "@/lib/all-pages";
import { HOME_COLUMNS, HOME_ROWS, type Cells } from "@/lib/home-cells";
import { ACCENT_NAMES, CHART_TYPES, PART_CHOICES, type HomeCustom, type WidgetCustom } from "@/lib/widget-custom";
import { availableToSpend, forecastDaily, openingBalance, usableForecastInput, type ForecastInput } from "./calculations";
import { monthEndBefore, netWorth, type NetWorthPoint } from "./net-worth";

export type ExpenditurePosting = { id: string; parentTransactionId?: string; amountMinor: bigint; currencyCode: string; postedOn: string; status: string; kind: string; reviewReasons?: string[]; version?: number; accountId?: string; personId?: string | null };
export function expenditurePosting(row: { id: string; parent_transaction_id?: string; account_id: string; posted_on: string; amount_minor: string; currency_code: string; status: string; kind: string; review_reasons?: string[]; version?: number; person_id?: string | null }): ExpenditurePosting {
  return { id: row.id, parentTransactionId: row.parent_transaction_id, accountId: row.account_id, postedOn: row.posted_on, amountMinor: BigInt(row.amount_minor), currencyCode: row.currency_code, status: row.status, kind: row.kind, reviewReasons: row.review_reasons, version: row.version, personId: row.person_id ?? null };
}
const expenditureInput = z.object({ view: z.enum(["original", "base"]), currencyCode: z.string().regex(/^[A-Z]{3}$/).refine(code => { try { minorDigits(code); return true; } catch { return false; } }), from: z.iso.date(), to: z.iso.date(), accountIds: z.array(z.uuid()).max(100).optional() }).refine(value => value.from <= value.to, "From date is after to date");
export type ExpenditureOptions = z.infer<typeof expenditureInput>;
type Totals = { incomeMinor: bigint; spendingMinor: bigint };
const empty = (): Totals => ({ incomeMinor: 0n, spendingMinor: 0n });
const serialize = (totals: Totals) => ({ incomeMinor: totals.incomeMinor.toString(), spendingMinor: totals.spendingMinor.toString(), netMinor: (totals.incomeMinor - totals.spendingMinor).toString() });
function add(totals: Totals, amount: bigint, kind: string) {
  if (kind === "refund") totals.spendingMinor -= amount;
  else if (amount > 0n) totals.incomeMinor += amount;
  else totals.spendingMinor -= amount;
}
export function reportExpenditure(rows: ExpenditurePosting[], rates: StoredRate[], input: ExpenditureOptions) {
  const options = expenditureInput.parse(input);
  const book = rateBook(rates, options.currencyCode);
  const perCurrency: Record<string, Totals> = {};
  const available = empty();
  const exclusions: { id: string; reason: string; currencyCode: string; postedOn: string; originalAmountMinor: string }[] = [];
  const postings: { id: string; parentTransactionId?: string; parentAmountMinor: string | null; parentAmountBasis: "canonical-record" | "effective-components" | "unavailable"; sourcePostings: { id: string; originalAmountMinor: string }[]; accountId?: string; kind: string; version?: number; postedOn: string; originalAmountMinor: string; originalCurrencyCode: string; reportingAmountMinor: string | null; rate: { ids: string[]; source: string; date: string; numerator: string; denominator: string } | null; rounding: { scaledNumerator: string; scaledDenominator: string; roundedMinor: string } | null }[] = [];
  let incomplete = false;
  let scopedTransactionCount = 0;
  const groups = new Map<string, ExpenditurePosting & { sourcePostings: { id: string; originalAmountMinor: string }[] }>();
  const parents = new Map<string, { metadata: string; amount: bigint | null; kind: string | null; effectiveAmount: bigint; kinds: Set<string>; personTransfers: number; plainTransfers: number }>();
  const ids = new Set<string>();
  for (const row of rows) {
    checkedDayTime(row.postedOn);
    if (typeof row.amountMinor !== "bigint") throw new Error("Bigint minor units required");
    minorDigits(row.currencyCode);
    if (ids.has(row.id)) throw new Error("Duplicate effective posting evidence");
    ids.add(row.id);
    if (row.personId && row.kind !== "transfer") throw new Error("Person postings must be transfer-like");
    const parentId = row.parentTransactionId ?? row.id;
    const metadata = JSON.stringify([row.accountId, row.currencyCode, row.postedOn, row.status, row.version, row.reviewReasons ?? []]);
    const parent = parents.get(parentId) ?? { metadata, amount: null, kind: null, effectiveAmount: 0n, kinds: new Set<string>(), personTransfers: 0, plainTransfers: 0 };
    if (parent.metadata !== metadata) throw new Error("Inconsistent canonical parent evidence");
    if (row.id === parentId) { parent.amount = row.amountMinor; parent.kind = row.kind; }
    parent.effectiveAmount += row.amountMinor;
    parent.kinds.add(row.kind);
    if (row.kind === "transfer" && row.personId) parent.personTransfers += 1;
    else if (row.kind === "transfer") parent.plainTransfers += 1;
    parents.set(parentId, parent);
    const key = `${parentId}:${row.kind}`;
    const group = groups.get(key);
    const source = { id: row.id, originalAmountMinor: row.amountMinor.toString() };
    if (group) { group.amountMinor += row.amountMinor; group.id = parentId; group.sourcePostings.push(source); }
    else groups.set(key, { ...row, sourcePostings: [source] });
  }
  for (const parent of parents.values()) if (parent.kinds.size > 1) {
    const pair = (left: string) => parent.kinds.size === 2 && parent.kinds.has(left) && parent.kinds.has("transfer");
    const restOfPayback = pair("ordinary") && parent.kind === "ordinary" || pair("refund") && parent.kind === "refund";
    const splitPurchase = pair("ordinary") && parent.kind !== "transfer" && parent.personTransfers > 0 && parent.plainTransfers === 0;
    const splitRefund = pair("refund") && parent.kind !== "transfer" && parent.personTransfers > 0 && parent.plainTransfers === 0;
    const linkedFee = pair("ordinary") && parent.kind === "transfer" && parent.personTransfers === 0;
    if (!restOfPayback && !splitPurchase && !splitRefund && !linkedFee) throw new Error("Inconsistent canonical parent classification");
  }
  for (const row of groups.values()) {
    if (row.postedOn < options.from || row.postedOn > options.to || (options.accountIds && !options.accountIds.includes(row.accountId ?? ""))) continue;
    scopedTransactionCount += row.sourcePostings.length;
    const exclude = (reason: string) => exclusions.push({ id: row.id, reason, currencyCode: row.currencyCode, postedOn: row.postedOn, originalAmountMinor: row.amountMinor.toString() });
    if (row.status !== "posted") { exclude("pending"); continue; }
    if (row.reviewReasons?.length || !["ordinary", "refund", "transfer"].includes(row.kind)) { exclude("classification-review"); incomplete = true; continue; }
    if (row.kind === "transfer") { exclude("transfer"); continue; }
    add(perCurrency[row.currencyCode] ??= empty(), row.amountMinor, row.kind);
    const parent = parents.get(row.parentTransactionId ?? row.id);
    if (!parent) throw new Error("Missing canonical parent evidence");
    const parentAmountBasis = parent.amount !== null ? "canonical-record" as const : parent.kinds.size === 1 ? "effective-components" as const : "unavailable" as const;
    const evidence = { id: row.id, parentTransactionId: row.parentTransactionId, parentAmountMinor: (parent.amount ?? (parent.kinds.size === 1 ? parent.effectiveAmount : null))?.toString() ?? null, parentAmountBasis, sourcePostings: row.sourcePostings.sort((a, b) => a.id.localeCompare(b.id)), accountId: row.accountId, kind: row.kind, version: row.version, postedOn: row.postedOn, originalAmountMinor: row.amountMinor.toString(), originalCurrencyCode: row.currencyCode };
    if (options.view === "original") {
      if (row.currencyCode === options.currencyCode) add(available, row.amountMinor, row.kind);
      postings.push({ ...evidence, reportingAmountMinor: row.currencyCode === options.currencyCode ? row.amountMinor.toString() : null, rate: null, rounding: null });
      continue;
    }
    const quote = book.quote(row.currencyCode, row.postedOn);
    const conversion = quote && convertFx({ amountMinor: row.amountMinor, from: row.currencyCode, to: options.currencyCode, rate: quote, source: quote.source, date: quote.date });
    if (!conversion || conversion.status !== "available") {
      exclude("missing-rate"); incomplete = true;
      postings.push({ ...evidence, reportingAmountMinor: null, rate: null, rounding: null });
      continue;
    }
    const converted = conversion.converted.amountMinor;
    add(available, converted, row.kind);
    postings.push({ ...evidence, reportingAmountMinor: converted.toString(), rate: { ids: quote.ids, source: conversion.source, date: conversion.date, numerator: conversion.rate.numerator.toString(), denominator: conversion.rate.denominator.toString() }, rounding: {
      scaledNumerator: (row.amountMinor * conversion.rate.numerator * 10n ** BigInt(minorDigits(options.currencyCode))).toString(),
      scaledDenominator: (conversion.rate.denominator * 10n ** BigInt(minorDigits(row.currencyCode))).toString(), roundedMinor: converted.toString(),
    } });
  }
  return { ...options, status: incomplete ? "incomplete" as const : "complete" as const, totals: incomplete ? null : serialize(available), availableTotals: serialize(available), perCurrency: Object.fromEntries(Object.entries(perCurrency).map(([currency, total]) => [currency, serialize(total)])), postings, exclusions,
    resultBasis: "accepted reviewed postings; statement completeness is not established" as const,
    conversionCoverage: { status: incomplete ? "incomplete" as const : "complete" as const, missingRateCount: exclusions.filter(row => row.reason === "missing-rate").length, excludedClassificationCount: exclusions.filter(row => row.reason === "classification-review").length },
    scopedTransactionCount, includedTransactionCount: postings.filter(row => options.view === "original" || row.reportingAmountMinor !== null).reduce((count, row) => count + row.sourcePostings.length, 0),
    includedCanonicalPostingCount: postings.filter(row => options.view === "original" || row.reportingAmountMinor !== null).length,
    policy: { rateDate: "in-force-on-posting-date" as const, pair: "direct-or-through-euro" as const, rounding: "per-posting-half-away-from-zero" as const, aggregation: "canonical-parent-financial-kind" as const },
    limitation: incomplete ? "Missing conversion evidence or excluded classifications are unknown; partial totals are not upper or lower bounds." : null };
}

const MONTHS = 12;
export const monthStart = (month: string, offset = 0) => {
  const [year = NaN, number = NaN] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 10);
};
const monthEnd = (month: string) => daysBefore(monthStart(month, 1), 1);
const earlier = (a: string, b: string) => a < b ? a : b;
type Metric = "spendingMinor" | "incomeMinor";
export function summarizeMonth(rows: SpendingRow[], rates: StoredRate[], currency: string, month: string, today: string) {
  const byDay = Map.groupBy(rows, row => row.posted_on);
  const within = (from: string, to: string) => [...byDay].flatMap(([day, items]) => day >= from && day <= to ? items : []);
  const sum = (items: SpendingRow[], from: string, to: string) => periodTotal(items, rates, currency, from, to);
  const last = month > today.slice(0, 7) ? month : today.slice(0, 7) < monthStart(month, MONTHS).slice(0, 7) ? today.slice(0, 7) : month;
  const months = Array.from({ length: MONTHS }, (_, index) => monthStart(last, index - MONTHS + 1).slice(0, 7)).map(key => {
    const from = monthStart(key), to = monthEnd(key);
    return { month: key, from, to, ...sum(within(from, to), from, to) };
  });
  const from = monthStart(month), to = monthEnd(month), previous = monthStart(month, -1).slice(0, 7);
  const current = within(from, to), days = (key: string, until: string) => {
    let total = 0n;
    return Array.from({ length: Number(until.slice(8)) }, (_, index) => {
      const day = `${key}-${String(index + 1).padStart(2, "0")}`;
      total += sum(byDay.get(day) ?? [], day, day).spendingMinor;
      return total.toString();
    });
  };
  const groups = (key: "category_id" | "merchant_id", metric: Metric) => [...Map.groupBy(current, row => row[key])]
    .map(([id, items]) => ({ id, minor: sum(items, from, to)[metric], count: items.length })).filter(group => group.minor > 0n).sort((a, b) => a.minor < b.minor ? 1 : a.minor > b.minor ? -1 : 0);
  const pace = days(month, month > today.slice(0, 7) ? `${month}-00` : earlier(to, today));
  const before = days(previous, monthEnd(previous));
  return { from, to, previous, months, total: sum(current, from, to), pace, before, beforeSoFarMinor: BigInt(before[Math.max(0, Math.min(before.length, pace.length) - 1)] ?? "0"),
    categories: groups("category_id", "spendingMinor"), merchants: groups("merchant_id", "spendingMinor"), sources: groups("merchant_id", "incomeMinor") };
}
export async function loadMonthSpending(db: Db, workspaceId: string, currency: string, month: string, today: string) {
  const from = earlier(monthStart(month, -1), monthStart(today.slice(0, 7), 1 - MONTHS)), lower = month < monthStart(today.slice(0, 7), 1 - MONTHS).slice(0, 7) ? monthStart(month, 1 - MONTHS) : from;
  const { rows, rates } = await loadSpendingRows(db, workspaceId, currency, lower, earlier(monthEnd(month) > today ? monthEnd(month) : today, "2100-12-31"));
  return summarizeMonth(rows, rates, currency, month, today);
}

export type SpendingRow = Parameters<typeof expenditurePosting>[0] & { category_id: string | null; merchant_id: string | null };
type Total = { incomeMinor: bigint; spendingMinor: bigint; partial: boolean; missing: string[] };
const day = (year: number, monthIndex: number, date: number) => new Date(Date.UTC(year, monthIndex, date)).toISOString().slice(0, 10);
const min = (a: string, b: string) => a < b ? a : b;
const LARGEST = 5;
const ROW_LIMIT = 50_000;
function periodTotal(rows: SpendingRow[], rates: StoredRate[], currencyCode: string, from: string, to: string): Total {
  const report = reportExpenditure(rows.filter(row => row.posted_on >= from && row.posted_on <= to).map(expenditurePosting), rates, { view: "base", currencyCode, from, to });
  return { incomeMinor: BigInt(report.availableTotals.incomeMinor), spendingMinor: BigInt(report.availableTotals.spendingMinor), partial: report.status === "incomplete",
    missing: [...new Set(report.exclusions.flatMap(row => row.reason === "missing-rate" ? [row.currencyCode] : []))] };
}
export function summarizeSpending(rows: SpendingRow[], rates: StoredRate[], currencyCode: string, today: string) {
  const [year = NaN, month = NaN, date = NaN] = today.split("-").map(Number);
  const total = (from: string, to: string, among = rows) => ({ from, to, ...periodTotal(among, rates, currencyCode, from, to) });
  const thisMonth = total(day(year, month - 1, 1), today);
  const lastMonthToDate = total(day(year, month - 2, 1), min(day(year, month - 2, date), day(year, month - 1, 0)));
  const categories = [...Map.groupBy(rows.filter(row => row.posted_on >= thisMonth.from), row => row.category_id)]
    .map(([id, group]) => ({ id, spendingMinor: total(thisMonth.from, today, group).spendingMinor }))
    .filter(group => group.spendingMinor !== 0n)
    .sort((a, b) => a.spendingMinor === b.spendingMinor ? 0 : a.spendingMinor < b.spendingMinor ? 1 : -1)
    .slice(0, LARGEST);
  return { thisMonth, lastMonthToDate, categories };
}
async function loadSpendingRows(db: Db, workspaceId: string, currencyCode: string, from: string, to: string) {
  async function loadRows() {
    const rows = await allPages<SpendingRow>((start, end, count) => db.from("effective_transactions")
      .select("id, parent_transaction_id, account_id, posted_on:counts_on, version, amount_minor::text, currency_code, status, kind, review_reasons, category_id, merchant_id, person_id", count ? { count } : undefined)
      .eq("workspace_id", workspaceId).gte("counts_on", from).lte("counts_on", to).order("id").range(start, end), 1000);
    if (rows.length > ROW_LIMIT) throw new Error("Spending history exceeds the summary limit");
    return rows;
  }
  const [rows, rates, loans] = await Promise.all([loadRows(), loadRates(db, workspaceId, currencyCode, { from, to }), loadLoanPayoutIds(db, workspaceId)]);
  return { rows: rows.map(row => loans.has(row.parent_transaction_id ?? row.id) ? { ...row, kind: "transfer" } : row), rates };
}
export const loadHomeSpending = cache(async (db: Db, workspaceId: string, currencyCode: string, today: string) => {
  const [year = NaN, month = NaN] = today.split("-").map(Number);
  const [{ rows, rates }, categories] = await Promise.all([loadSpendingRows(db, workspaceId, currencyCode, day(year, month - 2, 1), today),
    db.from("categories").select("id, name").eq("workspace_id", workspaceId).order("name").limit(500)]);
  if (categories.error) throw categories.error;
  return { ...summarizeSpending(rows, rates, currencyCode, today), categoryNames: new Map(categories.data.map(row => [row.id, row.name])) };
});

export { CARD_SMALLEST, HOME_COLUMNS,  phoneCells, type Cells } from "@/lib/home-cells";
const CARD_KEY = /^card:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const isWidgetKey = (key: string) => CARD_KEY.test(key);
const RETIRED_KEY = /^(artifact:[0-9a-f-]{36}|overview|insights|upcoming|spending|budgets|accounts|agents|history|recent|planning|goals)$/i;
export const dashboardLayoutSchema = z.array(z.string()).max(50)
  .transform(items => items.filter(key => !RETIRED_KEY.test(key)))
  .pipe(z.array(z.string().refine(isWidgetKey)).refine(items => new Set(items).size === items.length, "Widgets must be unique"));
export const cardWidgetKey = (id: string) => `card:${id.toLowerCase()}`;
export const cardIdFromKey = (key: string) => CARD_KEY.exec(key)?.[1] ?? null;
export function dashboardItems(saved: string[] | null) {
  return [...new Set(saved ?? [])].filter(isWidgetKey);
}
export function setWidget(items: string[], key: string, on: boolean) {
  if (!on) return items.filter(item => item !== key);
  if (items.includes(key)) return items;
  return [key, ...items];
}
export const cellsSchema = z.object({ w: z.number().int().min(1).max(HOME_COLUMNS), h: z.number().int().min(1).max(HOME_ROWS) });
const LEGACY_CARD_ROWS = 5;
export function suggestedCells(version: { suggested_w: number | null; suggested_h: number | null } | null): Cells {
  const saved = cellsSchema.safeParse({ w: version?.suggested_w, h: version?.suggested_h });
  return saved.success ? saved.data : { w: 6, h: LEGACY_CARD_ROWS };
}
export const widgetCellsSchema = z.record(z.string(), z.unknown()).transform(saved =>
  Object.fromEntries(Object.entries(saved).flatMap(([key, value]) => {
    const cells = cellsSchema.safeParse(value);
    return isWidgetKey(key) && cells.success ? [[key, cells.data] as const] : [];
  })));
const PART_ID = /^[A-Za-z][\w-]{0,60}$/;
const widgetCustomSchema = z.object({
  parts: z.record(z.string().regex(PART_ID), z.enum(PART_CHOICES)).refine(parts => Object.keys(parts).length <= 50).optional(),
  chart: z.enum(CHART_TYPES).optional(),
  accent: z.enum(ACCENT_NAMES).optional(),
}).strict();
export const homeCustomSchema = z.record(z.string(), z.unknown()).transform((saved): HomeCustom =>
  Object.fromEntries(Object.entries(saved).flatMap(([key, value]) => {
    const custom = widgetCustomSchema.safeParse(value);
    return cardIdFromKey(key) && custom.success ? [[key, custom.data satisfies WidgetCustom] as const] : [];
  })));
export function homeLayout(row: { items: unknown; cells?: unknown; custom?: unknown; version?: number } | null) {
  const items = row ? dashboardLayoutSchema.safeParse(row.items) : null;
  if (items && !items.success) return null;
  const shown = dashboardItems(items?.data ?? null);
  const cells = widgetCellsSchema.safeParse(row?.cells ?? {}).data ?? {};
  const custom = homeCustomSchema.safeParse(row?.custom ?? {}).data ?? {};
  return { items: shown, cells, custom, version: row?.version ?? 0 };
}
export function widgetCells(key: string, cells: Partial<Record<string, Cells>>, fallback?: Cells): Cells {
  return cells[key] ?? fallback ?? { w: 6, h: LEGACY_CARD_ROWS };
}

export type RibbonDay = { date: string; minor: string; low?: string; high?: string };
type RibbonEvent = { date: string; accountId: string; name: string; minor: string };
type RibbonSeries = { nowMinor: string; past: RibbonDay[]; future: RibbonDay[]; monthChangeMinor: string | null };
export type Ribbon = {
  today: string; currency: string; events: RibbonEvent[]; leftOut: string[];
  worth: RibbonSeries | null; cash: RibbonSeries | null; free: (RibbonSeries & { limitingDate: string }) | null;
};
export function buildRibbon({ today, points, book, accountCurrencies, worthNowMinor, worthMonthChangeMinor, plan }: {
  today: string; points: NetWorthPoint[]; book: RateBook; accountCurrencies: Map<string, string>;
  worthNowMinor: bigint | null; worthMonthChangeMinor: bigint | null; plan: ForecastInput | null;
}): Ribbon {
  const { currency } = book;
  const known = points.filter(point => point.known && point.date < today);
  const monthStart = monthEndBefore(today, 0);
  const changeSince = (past: RibbonDay[], now: bigint) => {
    const base = past.find(day => day.date === monthStart);
    return base ? (now - BigInt(base.minor)).toString() : null;
  };
  const worth = worthNowMinor === null ? null : {
    nowMinor: worthNowMinor.toString(), monthChangeMinor: worthMonthChangeMinor?.toString() ?? null, future: [],
    past: [...known.map(point => ({ date: point.date, minor: book.total(netWorth(point), point.date).toString() })), { date: today, minor: worthNowMinor.toString() }],
  };
  const usable = plan && usableForecastInput(plan);
  const leftOut = usable ? usable.excluded.filter(id => book.quote(accountCurrencies.get(id) ?? currency, today)) : [];
  const forecast = usable && forecastDaily(usable.input), available = usable && availableToSpend(usable.input);
  if (!usable || forecast?.status !== "available" || available?.status !== "available") return { today, currency, events: [], leftOut, worth, cash: null, free: null };
  const included = new Set(usable.input.accounts.map(account => account.id)), opening = forecast.opening.conservativeMinor;
  const past = known.map(point => ({ date: point.date, minor: book.total([...point.accountValues ?? []].flatMap(([id, amount]) => {
    const from = accountCurrencies.get(id);
    return from && included.has(id) ? [[from, amount] as const] : [];
  }), point.date).toString() }));
  const held = usable.input.accounts.reduce((sum, account) => account.balanceMinor === null ? sum : sum + account.balanceMinor - openingBalance(account), 0n), cashMinor = opening + held;
  const now = { date: today, minor: cashMinor.toString() };
  const ahead = forecast.days.filter(day => day.date > today);
  const freeMinor = available.amountMinor, lowest = [forecast.opening, ...forecast.days].find(day => day.date === available.limitingDate);
  const protectedMinor = (lowest?.conservativeMinor ?? opening) - freeMinor;
  return {
    today, currency, leftOut, worth,
    events: usable.input.events.filter(event => event.source !== "estimated" && event.date >= today).sort((a, b) => a.date.localeCompare(b.date))
      .map(event => ({ date: event.date, accountId: event.accountId, name: event.name ?? "", minor: event.expectedMinor.toString() })),
    cash: { nowMinor: cashMinor.toString(), monthChangeMinor: changeSince(past, cashMinor), past: [...past, now],
      future: [{ ...now, low: now.minor, high: now.minor }, ...ahead.map(day => ({ date: day.date, minor: day.expectedMinor.toString(), low: day.conservativeMinor.toString(), high: day.optimisticMinor.toString() }))] },
    free: { nowMinor: freeMinor.toString(), monthChangeMinor: null, past: [], limitingDate: available.limitingDate,
      future: [{ date: today, minor: (opening - protectedMinor).toString() }, ...ahead.map(day => ({ date: day.date, minor: (day.conservativeMinor - protectedMinor).toString() }))] },
  };
}
