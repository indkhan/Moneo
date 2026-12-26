import { recurringCadences, samePlan, shareAWord } from "./cadences";
import { absMinor } from "./minor";
import { checkedDayTime, calendarDate } from "./calendar";
import type { BalanceTransaction } from "./balances";
import { z } from "zod";
import type { Db, ReadonlyDb } from "@/lib/database";
import { categoryByName } from "@/lib/category-by-name";
import { formatMoney as formatCurrency } from "./format";
import { cache } from "react";
import { isCash } from "./own-transfers";
import { expandSchedule } from "./model";

export type RecurringTransaction = {
  id: string;
  date: string;
  description: string;
  amountMinor: bigint;
  currencyCode: string;
  accountId: string;
  merchantId?: string | null;
  payee?: string | null;
};
export type RecurringSeries = {
  cadence: typeof recurringCadences[number];
  label: string;
  accountId: string;
  currencyCode: string;
  amountMinMinor: bigint;
  amountMaxMinor: bigint;
  transactionIds: string[];
  occurrences: number;
  confidence: number;
  missingPeriods: number;
  anchorDate: string;
  runAnchorId: string;
  observedOccurrences: number;
  evidenceLimited: boolean;
  sameDateAlternatives: number;
  payeePayments: number;
};
const MAX_TRANSACTIONS = 10_000;
const AMOUNT_TOLERANCE_PERCENT = 15n;
function normalizeDescription(description: string): string {
  return description.toLowerCase().replace(/\b(?:invoice|reference|ref)[\s:#-]+[a-z0-9-]+\b/g, " ").replace(/\s+/g, " ").trim();
}
function amountFits(min: bigint, max: bigint) {
  const largest = absMinor(max) > absMinor(min) ? absMinor(max) : absMinor(min);
  return largest === 0n ? min === max : absMinor(max - min) * 100n <= largest * AMOUNT_TOLERANCE_PERCENT;
}
type CadenceRule = {cadence: RecurringSeries["cadence"]; tolerance: number; minimum: number} & ({days: number} | {months: number});
const cadences: CadenceRule[] = [
  {cadence: "weekly", days: 7, tolerance: 2, minimum: 6}, {cadence: "biweekly", days: 14, tolerance: 2, minimum: 5},
  {cadence: "monthly", months: 1, tolerance: 4, minimum: 3}, {cadence: "quarterly", months: 3, tolerance: 4, minimum: 3},
  {cadence: "yearly", months: 12, tolerance: 7, minimum: 3},
];
export function recurringDateTolerance(cadence: string): number {
  return cadences.find(item => item.cadence === cadence)?.tolerance ?? 0;
}
type ParsedDate = {timestamp: number; year: number; month: number; day: number};
function occurrenceIndex(anchor: ParsedDate, observed: ParsedDate, cadence: CadenceRule, expectedDates: Map<number, number>) {
  if ("days" in cadence) {
    const index = Math.round((observed.timestamp - anchor.timestamp) / (cadence.days * 86400000));
    return {index, difference: Math.abs(observed.timestamp - anchor.timestamp - index * cadence.days * 86400000) / 86400000};
  }
  const distance = (observed.year - anchor.year) * 12 + observed.month - anchor.month;
  let closest = {index: -1, difference: Infinity};
  const approximate = Math.floor(distance / cadence.months);
  for (const index of [approximate - 1, approximate, approximate + 1]) {
    if (index < 0) continue;
    let expected = expectedDates.get(index);
    if (expected === undefined) {
      const month = anchor.year * 12 + anchor.month + index * cadence.months;
      const day = new Date(0);
      day.setUTCFullYear(Math.floor(month / 12), month % 12 + 1, 0);
      day.setUTCDate(Math.min(anchor.day, day.getUTCDate()));
      expected = day.getTime(); expectedDates.set(index, expected);
    }
    const difference = Math.abs(observed.timestamp - expected) / 86400000;
    if (difference < closest.difference) closest = {index, difference};
  }
  return closest;
}
const CADENCE_DAYS: Record<RecurringSeries["cadence"], number> = { weekly: 7, biweekly: 14, monthly: 31, quarterly: 92, yearly: 366 };
export function stillRunning({ cadence }: Pick<RecurringSeries, "cadence">, lastPaidOn: string, today: string) {
  return checkedDayTime(today) - checkedDayTime(lastPaidOn) <= (CADENCE_DAYS[cadence] + 2 * recurringDateTolerance(cadence)) * 86400000;
}
export function detectRecurring(transactions: RecurringTransaction[]): RecurringSeries[] {
  if (transactions.length > MAX_TRANSACTIONS) throw new Error(`Too many transactions: ${transactions.length}`);
  const groups = new Map<string, RecurringTransaction[]>();
  const dates = new Map<string, ParsedDate>();
  for (const transaction of transactions) {
    if (!dates.has(transaction.date)) {
      const timestamp = checkedDayTime(transaction.date), date = new Date(timestamp);
      dates.set(transaction.date, {timestamp, year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate()});
    }
    if (transaction.amountMinor === 0n) continue;
    const sign = transaction.amountMinor < 0n ? "-" : transaction.amountMinor > 0n ? "+" : "0";
    const identity = transaction.merchantId ? `merchant:${transaction.merchantId}` : `description:${normalizeDescription(transaction.description)}`;
    const key = [transaction.accountId, transaction.currencyCode, sign, identity].join("\u0000");
    const group = groups.get(key);
    if (group) group.push(transaction);
    else groups.set(key, [transaction]);
  }
  const series: RecurringSeries[] = [];
  for (const group of groups.values()) {
    if (group.length < 3) continue;
    const candidates: {rows: RecurringTransaction[]; cadence: RecurringSeries["cadence"]; minimum: number; missing: number; difference: number}[] = [];
    const byDateAmount = new Map<string, RecurringTransaction>();
    for (const row of [...group].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
      const key = `${row.date}\0${row.amountMinor}`;
      if (!byDateAmount.has(key)) byDateAmount.set(key, row);
    }
    const sorted = [...byDateAmount.values()];
    for (const cadence of cadences) {
      const used = new Set<string>();
      for (let start = 0; start <= sorted.length - cadence.minimum; start++) {
        const first = sorted[start];
        const firstDate = first && dates.get(first.date);
        if (!first || !firstDate || used.has(first.id)) continue;
        const rows = [first];
        const expectedDates = new Map<number, number>();
        let previous = 0, missing = 0, difference = 0;
        let min = first.amountMinor, max = min;
        for (let next = start + 1; next < sorted.length; next++) {
          const following = sorted[next];
          const followingDate = following && dates.get(following.date);
          if (!following || !followingDate || used.has(following.id)) continue;
          const occurrence = occurrenceIndex(firstDate, followingDate, cadence, expectedDates);
          if (occurrence.index - previous > 3) break;
          if (occurrence.index <= previous || occurrence.difference > cadence.tolerance) continue;
          const nextMin = following.amountMinor < min ? following.amountMinor : min;
          const nextMax = following.amountMinor > max ? following.amountMinor : max;
          if (!amountFits(nextMin, nextMax)) continue;
          min = nextMin; max = nextMax;
          missing += occurrence.index - previous - 1; previous = occurrence.index;
          difference += occurrence.difference; rows.push(following);
        }
        if (rows.length >= cadence.minimum && missing <= rows.length - cadence.minimum) {
          rows.forEach(row => used.add(row.id));
          candidates.push({rows, cadence: cadence.cadence, minimum: cadence.minimum, missing, difference});
        }
      }
    }
    candidates.sort((a, b) => b.rows.length - a.rows.length || a.missing - b.missing || a.difference - b.difference || a.cadence.localeCompare(b.cadence));
    const assigned = new Set<string>();
    for (const candidate of candidates) {
      if (candidate.rows.some(row => assigned.has(row.id))) continue;
      const observed = candidate.rows;
      const ordered = observed.length > 1000 ? [...observed.slice(0, 1), ...observed.slice(-999)] : observed;
      const [anchor] = ordered;
      if (!anchor) continue;
      const selectedDates = new Set(ordered.map(row => row.date));
      const sameDateAlternatives = group.filter(row => selectedDates.has(row.date) &&
        amountFits(row.amountMinor < anchor.amountMinor ? row.amountMinor : anchor.amountMinor,
          row.amountMinor > anchor.amountMinor ? row.amountMinor : anchor.amountMinor)).length - ordered.length;
      observed.forEach(row => assigned.add(row.id));
      let min = anchor.amountMinor;
      let max = anchor.amountMinor;
      for (const item of ordered) {
        if (item.amountMinor < min) min = item.amountMinor;
        if (item.amountMinor > max) max = item.amountMinor;
      }
      if (!amountFits(min, max)) continue;
      const counts = new Map<string, number>();
      for (const item of ordered) counts.set(item.description.trim(), (counts.get(item.description.trim()) ?? 0) + 1);
      let label = anchor.description.trim();
      let best = 0;
      const until = observed.at(-1)?.date ?? anchor.date;
      for (const [candidate, count] of counts) {
        if (count > best || (count === best && candidate < label)) {
          label = candidate;
          best = count;
        }
      }
      const exactAmounts = min === max;
      const confidence = Math.max(0.1, Math.min(0.95, Math.round((0.6 + 0.05 * (ordered.length - candidate.minimum) + (exactAmounts ? 0.1 : 0) - 0.05 * candidate.missing) * 100) / 100));
      series.push({
        cadence: candidate.cadence,
        label: (anchor.payee?.trim() || label).slice(0, 120).trimEnd(),
        accountId: anchor.accountId,
        currencyCode: anchor.currencyCode,
        amountMinMinor: min,
        amountMaxMinor: max,
        transactionIds: ordered.map((item) => item.id),
        occurrences: ordered.length,
        confidence,
        missingPeriods: candidate.missing,
        anchorDate: anchor.date,
        runAnchorId: anchor.id,
        observedOccurrences: observed.length,
        evidenceLimited: observed.length > ordered.length,
        sameDateAlternatives,
        payeePayments: group.filter(row => row.date >= anchor.date && row.date <= until).length,
    });
    }
  }
  series.sort((a, b) =>
    a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1
    : a.currencyCode < b.currencyCode ? -1 : a.currencyCode > b.currencyCode ? 1
    : a.label < b.label ? -1 : a.label > b.label ? 1 : 0);
  return series;
}

export type OccurrencePosting = BalanceTransaction & { kind?: string; review_reasons?: string[] };
export type SettlementReceipt = { account_id: string; amount_minor: string; currency_code: string; kind: string; review_reasons: string[] };
export type OccurrenceSettlement = { id: string; assumption_id: string; scheduled_on: string; transaction_id: string; completes_occurrence: boolean; receipt: SettlementReceipt; undone_at: string | null; version?: number };
type Obligation = { id: string; account_id: string | null; amount_minor: string; currency_code: string };
function settlementReceipt(row: OccurrencePosting): SettlementReceipt {
  return { account_id: row.account_id, amount_minor: BigInt(row.canonical_amount_minor ?? row.amount_minor).toString(), currency_code: row.currency_code,
    kind: row.kind ?? "ordinary", review_reasons: [...(row.review_reasons ?? [])].sort() };
}
export function settlementPosting(item: Obligation, link: OccurrenceSettlement, ledger: OccurrencePosting[]) {
  const row = ledger.find(row => row.id === link.transaction_id);
  if (link.undone_at || !row || (row.status === "pending" && BigInt(row.pending_released_minor ?? "0") > 0n) || !["pending", "posted"].includes(row.status) || row.account_id !== item.account_id || row.currency_code !== item.currency_code ||
    row.kind !== "ordinary" || row.review_reasons?.length || JSON.stringify(settlementReceipt(row)) !== JSON.stringify(settlementReceipt({ ...row, ...link.receipt, canonical_amount_minor: link.receipt.amount_minor }))) return null;
  const amount = BigInt(row.canonical_amount_minor ?? row.amount_minor);
  return amount !== 0n && (amount < 0n) === (BigInt(item.amount_minor) < 0n) ? row : null;
}
export function reconcileOccurrence(item: Obligation, scheduledOn: string, settlements: OccurrenceSettlement[], ledger: OccurrencePosting[], asOf: string, startDate: string, timeZone: string) {
  const expected = BigInt(item.amount_minor);
  let fulfilled = 0n, complete = false;
  const events: { date: string; amountMinor: bigint; observed: boolean }[] = [];
  const seen = new Set<string>();
  for (const link of settlements) {
    if (link.undone_at || link.assumption_id !== item.id || link.scheduled_on !== scheduledOn) continue;
    const row = settlementPosting(item, link, ledger);
    if (!row || seen.has(row.id)) continue;
    const amount = BigInt(row.canonical_amount_minor ?? row.amount_minor);
    seen.add(row.id);
    fulfilled += amount;
    complete ||= link.completes_occurrence;
    const postingDate = row.status === "posted" && row.posted_at ? calendarDate(row.posted_at, timeZone) : row.posted_on;
    const alreadyReflected = row.status === "pending" ? amount < 0n && row.posted_on <= startDate :
      postingDate <= startDate && (!row.posted_at || Date.parse(row.posted_at) <= Date.parse(asOf));
    if (!alreadyReflected) events.push({ date: postingDate > startDate ? postingDate : startDate, amountMinor: BigInt(row.amount_minor), observed: true });
  }
  const remainder = expected - fulfilled;
  if (!complete && remainder !== 0n && (remainder < 0n) === (expected < 0n))
    events.push({ date: scheduledOn < startDate ? startDate : scheduledOn, amountMinor: remainder, observed: false });
  return events;
}

type Context = { supabase: Db; workspace: { id: string } };
export const scheduleFields = z.object({
  name: z.string().trim().min(1).max(120),
  amountMinor: z.string().regex(/^-?[1-9]\d{0,17}$/, "Amount cannot be zero"),
  cadence: z.enum(recurringCadences),
  startsOn: z.iso.date(),
  category: z.string().trim().max(100).nullable(),
}).strict();
export type ScheduleFields = z.infer<typeof scheduleFields>;
const versioned = z.object({ id: z.uuid(), version: z.number().int().min(0).max(2147483647) }).strict();
export const seriesSchema = z.object({ accountId: z.uuid(), label: z.string().trim().min(1).max(200), cadence: z.enum(recurringCadences), currencyCode: z.string().regex(/^[A-Z]{3}$/),
  evidence: z.array(versioned).min(3).max(1000), runAnchorId: z.uuid(), evidenceLimited: z.boolean() }).strict();
export type SeriesDecision = z.infer<typeof seriesSchema>;
async function categoryId({ supabase, workspace }: Context, name: string | null | undefined) {
  return name ? (await categoryByName(supabase, workspace.id, name)).id : null;
}
export async function createSchedule(context: Context, accountId: string, fields: ScheduleFields, id: string = crypto.randomUUID()) {
  const { supabase, workspace } = context;
  const { data: account, error: accountError } = await supabase.from("accounts").select("currency_code").eq("workspace_id", workspace.id).eq("id", accountId).is("archived_at", null).maybeSingle();
  if (accountError || !account) throw new Error("Account not found");
  const { data, error } = await supabase.from("financial_assumptions").insert({
    id, workspace_id: workspace.id, account_id: accountId, name: fields.name, kind: BigInt(fields.amountMinor) > 0n ? "income" : "expense",
    amount_minor: fields.amountMinor, currency_code: account.currency_code, cadence: fields.cadence, starts_on: fields.startsOn,
    category_id: await categoryId(context, fields.category), source: "user", confirmed: true, enabled: true,
  }).select("id").single();
  if (error) throw new Error(error.message);
  return data.id as string;
}
export async function editSchedule(context: Context, id: string, changes: Partial<ScheduleFields>, requestId: string) {
  const { supabase, workspace } = context;
  const { data: current, error: lookupError } = await supabase.from("financial_assumptions")
    .select("version, name, amount_minor::text, cadence, starts_on, category:categories(name)").eq("workspace_id", workspace.id).eq("id", id).is("removed_at", null).maybeSingle();
  if (lookupError || !current) throw new Error("This recurring payment was removed or is unavailable");
  const currentCategory = (Array.isArray(current.category) ? current.category[0] : current.category)?.name ?? null;
  const patch: Record<string, unknown> = {};
  if (changes.name !== undefined && changes.name !== current.name) patch.name = changes.name;
  if (changes.amountMinor !== undefined && changes.amountMinor !== current.amount_minor) {
    patch.amount_minor = changes.amountMinor; patch.kind = BigInt(changes.amountMinor) > 0n ? "income" : "expense";
  }
  if (changes.cadence !== undefined && changes.cadence !== current.cadence) patch.cadence = changes.cadence;
  if (changes.startsOn !== undefined && changes.startsOn !== current.starts_on) patch.starts_on = changes.startsOn;
  if (changes.category !== undefined && (changes.category || null) !== currentCategory) patch.category_id = await categoryId(context, changes.category);
  if (!Object.keys(patch).length) return;
  const { error } = await supabase.rpc("edit_assumption", { p_id: id, p_expected_version: current.version, p_patch: patch, p_request_id: requestId });
  if (error) throw new Error(error.message);
}
export async function removeSchedule({ supabase, workspace }: Context, id: string, requestId: string) {
  const { data: current } = await supabase.from("financial_assumptions").select("version").eq("workspace_id", workspace.id).eq("id", id).is("removed_at", null).maybeSingle();
  if (!current) throw new Error("This recurring payment was already removed");
  const { error } = await supabase.rpc("edit_assumption", { p_id: id, p_expected_version: current.version, p_patch: { removed: true }, p_request_id: requestId });
  if (error) throw new Error(error.message);
}
export async function decideSeries(context: Context, series: SeriesDecision, decision: "confirmed" | "dismissed", changes: Partial<ScheduleFields> = {}, requestId = crypto.randomUUID()) {
  const { data, error } = await context.supabase.rpc("review_recurring_series_versions", {
    p_decision: decision, p_account_id: series.accountId, p_label: series.label, p_cadence: series.cadence, p_currency_code: series.currencyCode,
    p_evidence: series.evidence, p_run_anchor_id: series.runAnchorId, p_evidence_limited: series.evidenceLimited,
  });
  if (error) throw new Error(error.message);
  const assumptionId = (data as { assumption_id: string | null } | null)?.assumption_id;
  if (decision === "confirmed" && assumptionId) await editSchedule(context, assumptionId, changes, requestId);
  return assumptionId ?? null;
}

export function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}
export function seriesKey(args: {
  accountId: string;
  currencyCode: string;
  cadence: string;
  label: string;
  runAnchorId?: string;
}): string {
  return [args.accountId, args.currencyCode, args.cadence, args.runAnchorId ? `run:${args.runAnchorId}` : normalizeLabel(args.label)].join("\0");
}
export function formatMoney(minor: string | bigint, currency: string, locale?:string): string {
  const value = typeof minor === "bigint" ? minor : BigInt(minor);
  const abs = absMinor(value);
  return `${value < 0n ? "−" : ""}${formatCurrency(abs,currency,locale)}`;
}
export function confidenceToPercent(confidence: number): number {
  return Math.round(confidence * 100);
}
const perYear: Record<string, bigint> = { weekly: 52n, biweekly: 26n, monthly: 12n, quarterly: 4n, yearly: 1n };
export function monthlyEquivalent(amountMinor: bigint, cadence: string): bigint {
  const times = perYear[cadence];
  if (!times) throw new Error(`Unknown cadence: ${cadence}`);
  const scaled = amountMinor * times * 2n, sign = scaled < 0n ? -1n : 1n;
  return (scaled + sign * 12n) / 24n;
}

const MAX_SUGGESTION_TRANSACTIONS = 10_000;
const PAGE_SIZE = 1000;
export type TxRow = {
  id: string; posted_on: string; description: string; amount_minor: string; currency_code: string; account_id: string;
  merchant_id: string | null; version: number; status: "posted"; kind: "ordinary"; review_reasons: string[]; meaning?: string | null;
  merchants?: { name: string } | null; organize_identities?: { kind: string; display_name: string } | null;
};
type Ranked = { series: Pick<RecurringSeries, "label" | "currencyCode" | "cadence" | "occurrences" | "observedOccurrences" | "payeePayments" | "amountMinMinor" | "amountMaxMinor">; evidence: { meaning?: string | null }[] };
const OFTEN = new Set(["weekly", "biweekly"]), PROVEN = 6;
const mostOfThePayee = ({ series }: Ranked) => series.observedOccurrences * 10 >= series.payeePayments * 6;
const isPay = ({ series, evidence }: Ranked) => series.amountMinMinor < 0n || evidence.some(row => row.meaning === "earned");
export function rankSuggestions<T extends Ranked>(pending: T[]) {
  const spread = ({ series }: T) => {
    const low = absMinor(series.amountMinMinor), high = absMinor(series.amountMaxMinor);
    const [small, large] = low < high ? [low, high] : [high, low];
    return large === 0n ? 0 : Number(((large - small) * 1000n) / large);
  };
  const ordered = [...pending].sort((a, b) => spread(a) - spread(b) || b.series.occurrences - a.series.occurrences);
  const seen = new Set<string>(), likely: T[] = [], lessLikely: T[] = [];
  for (const item of ordered) {
    const merchant = `${item.series.label.toLocaleLowerCase("en")}|${item.series.currencyCode}`;
    const steady = mostOfThePayee(item) || (spread(item) === 0 && item.series.occurrences >= 4 && !OFTEN.has(item.series.cadence));
    if (seen.has(merchant) || spread(item) > 150 || !steady || !isPay(item)) lessLikely.push(item);
    else likely.push(item);
    seen.add(merchant);
  }
  return { likely, sure: likely.filter(item => mostOfThePayee(item) && (spread(item) === 0 || item.series.occurrences >= PROVEN)), lessLikely };
}
type Schedule = Pick<Parameters<typeof expandSchedule>[0], "account_id" | "amount_minor" | "currency_code" | "cadence" | "starts_on" | "ends_on" | "schedule_anchor_on"> & { id: string; name: string };
export function plannedByHand({ series, evidence }: { series: Pick<RecurringSeries, "accountId" | "currencyCode" | "cadence" | "label">; evidence: Pick<TxRow, "posted_on" | "amount_minor" | "description">[] }, schedules: Schedule[]) {
  const latest = evidence.at(-1);
  if (!latest) return null;
  const next = (item: Omit<Schedule, "id" | "name">) => expandSchedule(item, latest.posted_on, 400, 0).map(event => ({ accountId: event.accountId, date: event.date, amountMinor: event.expectedMinor }));
  const seen = next({ account_id: series.accountId, amount_minor: latest.amount_minor, currency_code: series.currencyCode, cadence: series.cadence, starts_on: latest.posted_on, ends_on: null, schedule_anchor_on: null });
  const twins = schedules.filter(item => item.currency_code === series.currencyCode && item.cadence === series.cadence && next(item).slice(0, 1).some(first => seen.some(event => samePlan(first, event))));
  const same = twins.find(item => shareAWord(item.name, `${series.label} ${latest.description}`)), twin = same ?? twins[0];
  return twin ? { name: twin.name, same: Boolean(same) } : null;
}
export const loadSuggestions = cache(async (supabase: ReadonlyDb, workspace: { id: string }) => {
  const storedQuery = Promise.resolve(supabase.from("recurring_series")
    .select("id, account_id, normalized_label, cadence, currency_code, status, assumption_id, run_anchor_id, label, evidence_invalidated, evidence_baseline, recurring_series_transactions(transaction_id), assumption:financial_assumptions(id,name,amount_minor::text,cadence,starts_on,source,confirmed,enabled,removed_at,category:categories(name))")
    .eq("workspace_id", workspace.id));
  const schedulesQuery = Promise.resolve(supabase.from("financial_assumptions").select("id, name, account_id, amount_minor::text, currency_code, cadence, starts_on, ends_on, schedule_anchor_on")
    .eq("workspace_id", workspace.id).eq("confirmed", true).eq("enabled", true).is("removed_at", null).limit(1000));

  const rows: TxRow[] = [];
  let queryError: string | null = null;
  let cursor: TxRow | undefined;
  while (rows.length <= MAX_SUGGESTION_TRANSACTIONS) {
    let query = supabase.from("transactions")
      .select("id, posted_on, description, amount_minor::text, currency_code, account_id, merchant_id, version, status, kind, review_reasons, meaning, merchants(name), organize_identities(kind, display_name)")
      .eq("workspace_id", workspace.id)
      .eq("status", "posted")
      .eq("kind", "ordinary").filter("review_reasons", "eq", "{}")
      .order("posted_on", { ascending: false }).order("id", { ascending: false });
    if (cursor) query = query.or(`posted_on.lt.${cursor.posted_on},and(posted_on.eq.${cursor.posted_on},id.lt.${cursor.id})`);
    const size = Math.min(PAGE_SIZE, MAX_SUGGESTION_TRANSACTIONS + 1 - rows.length);
    const { data, error } = await query.range(0, size - 1);
    if (error) { queryError = error.message; break; }
    const page = (data ?? []) as unknown as TxRow[];
    rows.push(...page);
    if (page.length < size) break;
    cursor = page.at(-1);
  }
  const [{ data: storedData, error: storedError }, { data: schedules, error: schedulesError }] = await Promise.all([storedQuery, schedulesQuery]);
  const stored = storedData ?? [], found = new Set(stored.map(item => item.assumption_id));
  const byHand = (schedules ?? []).filter(item => !found.has(item.id)) as unknown as Schedule[];
  const truncated = rows.length > MAX_SUGGESTION_TRANSACTIONS;
  const cutoff = rows[MAX_SUGGESTION_TRANSACTIONS]?.posted_on ?? null;
  if (cutoff) rows.splice(0, rows.length, ...rows.filter(row => row.posted_on > cutoff));
  const observedFrom = rows.at(-1)?.posted_on;
  const observedTo = rows[0]?.posted_on;

  let detected: RecurringSeries[] = [];
  let detectError: string | null = null;
  if (!queryError) {
    try {
      detected = detectRecurring(rows.filter(row => row.organize_identities?.kind !== "own_account" && !isCash(row.description)).map(row => ({ id: row.id, date: row.posted_on, description: row.description, amountMinor: BigInt(row.amount_minor),
        currencyCode: row.currency_code, accountId: row.account_id, merchantId: row.merchant_id,
        payee: row.merchants?.name ?? row.organize_identities?.display_name })));
    } catch (error) {
      detectError = error instanceof Error ? error.message : String(error);
    }
  }
  const byId = new Map(rows.map(row => [row.id, row]));
  const candidates = detected.map(series => {
    const related = stored.filter(item => item.account_id === series.accountId && item.currency_code === series.currencyCode &&
      (item.run_anchor_id === series.runAnchorId || item.recurring_series_transactions?.some(link => series.transactionIds.includes(link.transaction_id))));
    const exact = related.filter(item => item.cadence === series.cadence);
    const state = related.length === 1 && exact.length === 1 ? exact[0] : undefined;
    const allDismissed = related.length > 0 && related.every(item => item.status === "dismissed");
    const confirmedOtherCadence = related.some(item => item.cadence !== series.cadence && item.status === "confirmed");
    const status = state?.status ?? (allDismissed ? "dismissed" : confirmedOtherCadence ? "confirmed" : "pending");
    const assumption = state ? (Array.isArray(state.assumption) ? state.assumption[0] : state.assumption) : undefined;
    const evidence = series.transactionIds.map(id => byId.get(id)).filter((row): row is TxRow => Boolean(row));
    return { series, related, status, assumption, evidence, twin: status === "pending" ? plannedByHand({ series, evidence }, byHand) : null };
  });
  const superseded = candidates.filter(item => item.status === "pending" && candidates.some(other => other !== item && sameRun(item, other) && firstDate(other) > lastDate(item)));
  const pending = candidates.filter(item => item.status === "pending" && !item.twin?.same && !superseded.includes(item)), reviewed = candidates.filter(item => item.status !== "pending");
  const invalidated = stored.filter(series => series.evidence_invalidated);

  return { candidates, pending, reviewed, superseded, invalidated, truncated, cutoff, observedFrom, observedTo, detected, queryError, storedError: (storedError ?? schedulesError)?.message ?? null, detectError };
});
export type Suggestion = Awaited<ReturnType<typeof loadSuggestions>>["candidates"][number];
type Run = { series: RecurringSeries; evidence: TxRow[] };
const firstDate = (item: Run) => item.evidence[0]?.posted_on ?? "";
const lastDate = (item: Run) => item.evidence.at(-1)?.posted_on ?? "";
const sameRun = (a: Run, b: Run) => a.series.accountId === b.series.accountId && a.series.currencyCode === b.series.currencyCode
  && a.series.cadence === b.series.cadence && normalizeLabel(a.series.label) === normalizeLabel(b.series.label);
export function olderRuns<T extends Run>(superseded: T[], item: Run) {
  return superseded.filter(other => sameRun(other, item) && lastDate(other) < firstDate(item));
}
export function seriesDecision({ series, evidence }: Pick<Suggestion, "series" | "evidence">) {
  return { accountId: series.accountId, label: series.label, cadence: series.cadence, currencyCode: series.currencyCode,
    evidence: evidence.map(row => ({ id: row.id, version: row.version })), runAnchorId: series.runAnchorId, evidenceLimited: series.evidenceLimited };
}
export function priceChanges(candidates: Suggestion[]) {
  return candidates.flatMap(item => {
    const [related] = item.related;
    const schedule = item.assumption, linked = related && item.related.length === 1 ? related.recurring_series_transactions ?? [] : null;
    const latest = item.evidence.at(-1);
    if (item.status !== "confirmed" || !related || !linked || (item.series && related.cadence && related.cadence !== item.series.cadence) || !schedule?.confirmed || !schedule.enabled || schedule.removed_at || !latest) return [];
    if (linked.some(link => link.transaction_id === latest.id) || latest.amount_minor === schedule.amount_minor) return [];
    return [{ ...item, schedule, latest }];
  });
}
