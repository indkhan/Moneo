import { createHash } from "node:crypto";
import { z } from "zod";
import { INSIGHT_TYPES } from "@/lib/insight-types";
import { formatMoney } from "./format";
import { minorDigits } from "./fx";
import { buildSourceCoverage, sourceCoverageNeedsReview, type SourceCoverage } from "./source-coverage";
import { dayTime, daysAfter, daysBefore } from "./calendar";
import { absMinor } from "./minor";
import { samePlan, shareAWord } from "./twin";
import type { ForecastEvent } from "./calculations";

export type ReviewTransaction = { id: string; account_id?: string; parent_transaction_id?: string; posted_on: string; amount_minor: string; currency_code: string; status: string; kind: string; review_reasons?: string[]; category_id: string | null; merchant_id: string | null; person_id?: string | null };

function buildReviewInvestigation(rows: ReviewTransaction[], period: { from: string; to: string }, categories: { id: string; name: string }[], merchants: { id: string; name: string }[]) {
  const first = dayTime(period.from), last = dayTime(period.to);
  if (!Number.isFinite(first) || !Number.isFinite(last) || first > last) throw new Error("Invalid review period");
  const days = Math.floor((last - first) / 86400000) + 1;
  const comparisonPeriod = { from: new Date(first - days * 86400000).toISOString().slice(0, 10), to: new Date(first - 86400000).toISOString().slice(0, 10) };
  function groups(column: "category_id" | "merchant_id", names: { id: string; name: string }[]) {
    const labels = new Map(names.map(name => [name.id, name.name]));
    const result = new Map<string, { id: string | null; name: string; currency: string; current: bigint; previous: bigint; sources: Set<string> }>();
    for (const row of rows) {
      if (row.status !== "posted" || row.kind === "transfer" || row.review_reasons?.length || row.posted_on < comparisonPeriod.from || row.posted_on > period.to) continue;
      const amount = BigInt(row.amount_minor), spending = amount < 0n ? -amount : row.kind === "refund" ? -amount : 0n;
      if (spending === 0n) continue;
      const id = row[column], key = JSON.stringify([id, row.currency_code]);
      const group = result.get(key) ?? { id, name: id ? labels.get(id) ?? "Unknown" : column === "category_id" ? "Uncategorized" : "Unknown merchant", currency: row.currency_code, current: 0n, previous: 0n, sources: new Set<string>() };
      if (row.posted_on >= period.from) { group.current += spending; if (group.sources.size < 5) group.sources.add(`/money/transactions?transaction=${row.parent_transaction_id ?? row.id}`); }
      else group.previous += spending;
      result.set(key, group);
    }
    return [...result.values()].sort((a, b) => a.current > b.current ? -1 : a.current < b.current ? 1 : a.name.localeCompare(b.name)).slice(0, 50)
      .map(group => ({ id: group.id, name: group.name, currency: group.currency, spendingMinor: group.current.toString(), previousSpendingMinor: group.previous.toString(), changeMinor: (group.current - group.previous).toString(), sourceLinks: [...group.sources] }));
  }
  return { comparisonPeriod, categories: groups("category_id", categories), merchants: groups("merchant_id", merchants) };
}

export const insightPreferencesSchema = z.object({ important_only: z.boolean().default(true),
  minimum_change_minor: z.string().regex(/^\d{1,19}$/).refine(value => BigInt(value) <= 9223372036854775807n).default("2000"), currency_code: z.string().refine(value => { try { minorDigits(value); return true; } catch { return false; } }).default("EUR"),
  upcoming_days: z.number().int().min(1).max(30).default(7), max_items: z.number().int().min(1).max(20).default(8) });
export const DEFAULT_INSIGHT_PREFERENCES = insightPreferencesSchema.parse({});
export function defaultInsightPreferences(currency: string): InsightPreferences {
  return { ...DEFAULT_INSIGHT_PREFERENCES, currency_code: currency, minimum_change_minor: (20n * 10n ** BigInt(minorDigits(currency))).toString() };
}
export type InsightPreferences = z.infer<typeof insightPreferencesSchema>;
const SEVERITY: readonly (typeof INSIGHT_TYPES[number])[] = ["cash_shortfall", "upcoming_obligations", "budget_pressure", "unusual_activity", "spending_changes", "recurring_changes", "data_quality", "goal_progress", "asset_debt"];
type Move = { fromAccountId: string; toAccountId: string; amountMinor: string; date: string };
export type Insight = { key: string; type: typeof INSIGHT_TYPES[number]; priority: "important" | "context"; title: string; detail: string; href: string; asOf: string; sourceCoverage: SourceCoverage; move?: Move };
export type AccountShortfall = { accountId: string; name: string; shortfallMinor: string; date: string; donor: { accountId: string; name: string; spareMinor: string } | null };

export function accountShortfalls(accounts: { accountId: string; amountMinor: bigint; shortfallMinor: bigint; firstShortfallDate: string | null }[], names: Map<string, string>): AccountShortfall[] {
  return accounts.flatMap(account => {
    const date = account.firstShortfallDate;
    if (account.shortfallMinor <= 0n || !date) return [];
    const donor = accounts.filter(other => other.accountId !== account.accountId && other.amountMinor >= account.shortfallMinor)
      .sort((a, b) => a.amountMinor === b.amountMinor ? 0 : a.amountMinor < b.amountMinor ? 1 : -1)[0];
    return [{ accountId: account.accountId, name: names.get(account.accountId) ?? "An account", shortfallMinor: account.shortfallMinor.toString(), date,
      donor: donor ? { accountId: donor.accountId, name: names.get(donor.accountId) ?? "another account", spareMinor: donor.amountMinor.toString() } : null }];
  });
}
export type TwinBill = { first: string; second: string; amountMinor: string };

export function twinBills(events: ForecastEvent[]): TwinBill[] {
  const bills = events.filter(event => event.source === "confirmed" && event.name && event.expectedMinor < 0n);
  const found = new Map<string, TwinBill>();
  bills.forEach((bill, index) => bills.slice(index + 1).forEach(other => {
    if (other.name === bill.name || !samePlan({ ...bill, amountMinor: bill.expectedMinor }, { ...other, amountMinor: other.expectedMinor })) return;
    const [first = "", second = ""] = [bill.name ?? "", other.name ?? ""].sort();
    if (shareAWord(first, second)) found.set(`${first}\n${second}`, { first, second, amountMinor: absMinor(bill.expectedMinor).toString() });
  }));
  return [...found.values()];
}

export type InsightInput = {
  today: string; currency: string; locale?: string; transactions: (ReviewTransaction & { account_id?: string })[]; categories: { id: string; name: string }[];
  canonicalTransactions?: (ReviewTransaction & { account_id?: string })[];
  sourceCoverage?: SourceCoverage;
  forecastSourceCoverage?: SourceCoverage;
  budgets: { id: string; name: string; currency: string; spentMinor: string; allowanceMinor: string; partial: boolean; sourceCoverage?: SourceCoverage }[];
  recurring: { id: string; label: string; evidence_invalidated: boolean; evidence?: unknown }[];
  obligations: { id: string; name: string; date: string; amountMinor: string; currency: string }[];
  goals: { id: string; name: string; targetMinor: string; savedMinor: string | null; savedAsOf: string | null }[];
  wealth: { id: string; name: string; kind: string; amountMinor: string; currency: string; asOf: string }[];
  missingInputs: string[]; available: { amountMinor: string; limitingDate: string } | null;
  accountShortfalls?: AccountShortfall[]; twinBills?: TwinBill[];
};

export function buildInsights(input: InsightInput, preferences: InsightPreferences, muted: readonly string[] = [], dismissedKeys: readonly string[] = []): Insight[] {
  const results: Insight[] = [];
  const coverage = input.sourceCoverage ?? buildSourceCoverage({ from: "0001-01-01", to: input.today }, input.transactions);
  const dismissed = new Set(dismissedKeys);
  function add(type: Insight["type"], entity: string, evidence: unknown, title: string, detail: string, href: string, priority: Insight["priority"] = "important", move?: Move) {
    if (muted.includes(type) || preferences.important_only && priority === "context") return;
    const key = createHash("sha256").update(JSON.stringify([type, entity, evidence])).digest("hex");
    if (dismissed.has(key)) return;
    const sourceCoverage = type === "budget_pressure" ? input.budgets.find(budget => budget.id === entity)?.sourceCoverage ?? coverage
      : ["cash_shortfall", "upcoming_obligations"].includes(type) ? input.forecastSourceCoverage ?? coverage
      : type === "goal_progress" || type === "asset_debt" ? buildSourceCoverage({ from: input.today, to: input.today, recordBasis: type === "goal_progress" ? "manual_goals" : "manual_wealth" }, []) : coverage;
    results.push({ key, type, title, detail, href, priority, asOf: input.today, sourceCoverage, ...(move ? { move } : {}) });
  }
  const money = (amount: bigint | string, currency: string) => formatMoney(amount, currency, input.locale);
  const from = `${input.today.slice(0, 7)}-01`;
  const investigation = buildReviewInvestigation(input.transactions, { from, to: input.today }, input.categories, []);
  for (const group of investigation.categories) {
    const previous = BigInt(group.previousSpendingMinor), change = BigInt(group.changeMinor);
    const uncertain = input.transactions.some(row => row.status === "posted" && row.review_reasons?.length && row.currency_code === group.currency
      && row.posted_on >= investigation.comparisonPeriod.from && row.posted_on <= input.today && (row.category_id === null || row.category_id === group.id));
    if (group.currency !== preferences.currency_code || previous <= 0n || change < BigInt(preferences.minimum_change_minor) || change * 5n < previous || uncertain) continue;
    add("spending_changes", group.id ?? "uncategorized", [from, input.today, group.currency, group.spendingMinor, group.previousSpendingMinor], `${group.name} is up`,
      `${money(group.spendingMinor, group.currency)} in ${from}–${input.today}, ${money(group.previousSpendingMinor, group.currency)} in ${investigation.comparisonPeriod.from}–${investigation.comparisonPeriod.to}.`, group.sourceLinks[0] ?? "/money/transactions");
  }
  for (const budget of input.budgets) {
    const spent = BigInt(budget.spentMinor), allowance = BigInt(budget.allowanceMinor);
    if (budget.partial || budget.sourceCoverage && sourceCoverageNeedsReview(budget.sourceCoverage) || (allowance > 0n ? spent * 5n < allowance * 4n : allowance - spent >= 0n)) continue;
    add("budget_pressure", budget.id, [input.today.slice(0, 7), budget.currency, budget.spentMinor, budget.allowanceMinor], `${budget.name} is ${spent > allowance ? "over budget" : "close to its budget"}`,
      `${money(spent, budget.currency)} of ${money(allowance, budget.currency)} in ${input.today.slice(0, 7)}.`, "/plan/spending");
  }
  const reviewed = (input.canonicalTransactions ?? input.transactions).filter(row => row.status === "posted" && row.kind === "ordinary" && !row.person_id && !row.review_reasons?.length && BigInt(row.amount_minor) < 0n && row.posted_on <= input.today);
  for (const row of reviewed.filter(row => row.posted_on >= daysBefore(input.today, 6))) {
    const peers = reviewed.filter(peer => peer.id !== row.id && peer.account_id === row.account_id && peer.currency_code === row.currency_code && peer.posted_on < row.posted_on).map(peer => -BigInt(peer.amount_minor)).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    if (peers.length < 10 || row.currency_code !== preferences.currency_code) continue;
    const lowMiddle = peers[Math.floor((peers.length - 1) / 2)], highMiddle = peers[Math.floor(peers.length / 2)];
    if (lowMiddle === undefined || highMiddle === undefined) continue;
    const median = peers.length % 2 ? highMiddle : (lowMiddle + highMiddle + 1n) / 2n;
    const amount = -BigInt(row.amount_minor);
    if (median <= 0n || amount < median * 3n || amount - median < BigInt(preferences.minimum_change_minor)) continue;
    add("unusual_activity", row.id, [row.posted_on, row.amount_minor, row.currency_code, median.toString(), peers.length], "Unusually large payment",
      `${money(amount, row.currency_code)} on ${row.posted_on}, usually around ${money(median, row.currency_code)}. The middle of ${peers.length} earlier payments from this account.`, `/money/transactions?transaction=${row.parent_transaction_id ?? row.id}`);
  }
  for (const series of input.recurring.filter(series => series.evidence_invalidated)) add("recurring_changes", series.id, series.evidence ?? "invalidated", `${series.label} changed`, "Check that it still repeats.", "/money/recurring");
  for (const { first, second, amountMinor } of input.twinBills ?? []) add("recurring_changes", `${first}\n${second}`, amountMinor, "Planned twice?", `${first} and ${second}, ${money(amountMinor, input.currency)} each.`, "/money/recurring");
  const lookahead = daysAfter(input.today, preferences.upcoming_days);
  for (const obligation of input.obligations.filter(row => row.date >= input.today && row.date <= lookahead && BigInt(row.amountMinor) < 0n)) add("upcoming_obligations", obligation.id, [obligation.date, obligation.amountMinor, obligation.currency], `${obligation.name} is upcoming`, `${money(obligation.amountMinor, obligation.currency)} on ${obligation.date}.`, "/plan");
  if (input.available && BigInt(input.available.amountMinor) < 0n) add("cash_shortfall", "forecast", [input.available.amountMinor, input.available.limitingDate, input.currency], "Cash runs short", `${money(input.available.amountMinor, input.currency)} around ${input.available.limitingDate}.`, "/plan");
  for (const short of input.accountShortfalls ?? []) {
    const amount = money(short.shortfallMinor, input.currency);
    add("cash_shortfall", short.accountId, [short.shortfallMinor, short.date, input.currency, short.donor?.accountId ?? null], `${short.name} runs short`,
      `${short.name} drops ${amount} below what you keep aside around ${short.date}.${short.donor ? ` Moving ${amount} from ${short.donor.name}, which has ${money(short.donor.spareMinor, input.currency)} to spare, would cover it.` : ""}`,
      `/plan?account=${encodeURIComponent(short.accountId)}`, "important", short.donor ? { fromAccountId: short.donor.accountId, toAccountId: short.accountId, amountMinor: short.shortfallMinor, date: short.date } : undefined);
  }
  for (const goal of input.goals) if (goal.savedMinor !== null && goal.savedAsOf !== null && goal.savedAsOf <= input.today && BigInt(goal.targetMinor) > 0n && BigInt(goal.savedMinor) * 10n >= BigInt(goal.targetMinor) * 9n) add("goal_progress", goal.id, [goal.savedMinor, goal.targetMinor, goal.savedAsOf], `${goal.name} is almost there`, `At least 90% saved on ${goal.savedAsOf}.`, "/plan/goals", "context");
  for (const item of input.wealth.filter(item => item.asOf === input.today)) add("asset_debt", item.id, [item.amountMinor, item.currency, item.asOf], `${item.name} was updated`, `${money(item.amountMinor, item.currency)} on ${item.asOf}.`, "/money/wealth", "context");
  for (const missing of [...new Set(input.missingInputs)].sort()) add("data_quality", missing, missing, "Something is missing", missing, "/plan");
  const severity = (type: Insight["type"]) => SEVERITY.indexOf(type);
  return results.sort((a, b) => (a.priority === "important" ? 0 : 1) - (b.priority === "important" ? 0 : 1) || severity(a.type) - severity(b.type) || a.key.localeCompare(b.key)).slice(0, preferences.max_items);
}
