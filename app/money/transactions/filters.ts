import { isCalendarDate, dayTime } from "@/lib/finance/calendar";
import type { RateBook } from "@/lib/finance/fx";
import { counts } from "./labels";
import { needsCategory } from "@/lib/finance/transaction-input";
import { containingText } from "@/lib/like-pattern";
import type { SupabaseClient } from "@supabase/supabase-js";
import { organizationDescriptionKey } from "@/lib/import/organization";

export const TRANSACTION_SORTS = ["date-desc", "date-asc", "amount-desc", "amount-asc"] as const;
export type TransactionSort = (typeof TRANSACTION_SORTS)[number];
export const DEFAULT_SORT: TransactionSort = "date-desc";
export const SORT_ORDER: Record<TransactionSort, { column: "posted_on" | "amount_minor"; ascending: boolean }> = {
  "date-desc": { column: "posted_on", ascending: false }, "date-asc": { column: "posted_on", ascending: true },
  "amount-desc": { column: "amount_minor", ascending: false }, "amount-asc": { column: "amount_minor", ascending: true },
};
const TRANSACTION_GROUPS = ["category", "merchant", "month"] as const;
export type TransactionGroup = (typeof TRANSACTION_GROUPS)[number];
const TRANSACTION_KINDS = ["ordinary", "transfer", "refund", "unsure", "neither"] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];
export const isTransactionKind = (value: unknown): value is TransactionKind => (TRANSACTION_KINDS as readonly unknown[]).includes(value);
export type ParsedTransactionParams = {
  q?: string; from?: string; to?: string; accountId?: string; status?: "posted" | "pending"; kind?: TransactionKind;
  direction?: "income" | "outflow"; categoryId?: string; uncategorized?: boolean; merchantId?: string; merchantUnknown?: boolean;
  tag?: string; eventName?: string; minAmountMinor?: string; maxAmountMinor?: string; sort: TransactionSort;
  page?: number; transactionId?: string; group?: TransactionGroup;
};
const UUID = /^[0-9a-f-]{36}$/i, MINOR = /^-?\d+$/, BIGINT_MIN = -(2n ** 63n), BIGINT_MAX = 2n ** 63n - 1n;
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;

export function parseMinorUnits(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || !MINOR.test(trimmed)) return undefined;
  try { const value = BigInt(trimmed); return value >= BIGINT_MIN && value <= BIGINT_MAX ? value.toString() : undefined; } catch { return undefined; }
}
export const normalizeTag = (raw: unknown) => typeof raw === "string" ? (t => t && t.length <= 40 ? t : undefined)(raw.trim().toLowerCase()) : undefined;
export const normalizeEventName = (raw: unknown) => typeof raw === "string" ? (t => t && t.length <= 120 ? t : undefined)(raw.trim()) : undefined;
const parsePage = (raw: string | undefined) => raw && /^\d{1,6}$/.test(raw) && Number(raw) > 1 ? Number(raw) : undefined;

export function parseTransactionParams(raw: Record<string, string | string[] | undefined>): ParsedTransactionParams {
  const sortRaw = first(raw.sort);
  const sort: TransactionSort = (TRANSACTION_SORTS as readonly string[]).includes(sortRaw ?? "") ? (sortRaw as TransactionSort) : DEFAULT_SORT;
  const q = first(raw.q)?.trim().slice(0, 200) || undefined, from = first(raw.from), to = first(raw.to);
  const accountId = first(raw.account), status = first(raw.status), kind = first(raw.kind), direction = first(raw.direction);
  const category = first(raw.category), merchant = first(raw.merchant), tag = normalizeTag(first(raw.tag));
  const eventName = normalizeEventName(first(raw.event)), group = first(raw.group), transactionId = first(raw.transaction);
  const minAmountMinor = parseMinorUnits(first(raw.minAmount)), maxAmountMinor = parseMinorUnits(first(raw.maxAmount)), page = parsePage(first(raw.page));
  return {
    ...(q ? { q } : {}), ...(from && isCalendarDate(from) ? { from } : {}), ...(to && isCalendarDate(to) ? { to } : {}),
    ...(accountId && UUID.test(accountId) ? { accountId } : {}), ...(status === "posted" || status === "pending" ? { status } : {}),
    ...(isTransactionKind(kind) ? { kind } : {}), ...(direction === "income" || direction === "outflow" ? { direction } : {}),
    ...(category === "none" ? { uncategorized: true } : category && UUID.test(category) ? { categoryId: category } : {}),
    ...(merchant === "none" ? { merchantUnknown: true } : merchant && UUID.test(merchant) ? { merchantId: merchant } : {}),
    ...(tag ? { tag } : {}), ...(eventName ? { eventName } : {}),
    ...(minAmountMinor !== undefined ? { minAmountMinor } : {}), ...(maxAmountMinor !== undefined ? { maxAmountMinor } : {}),
    sort, ...(page ? { page } : {}), ...(transactionId && UUID.test(transactionId) ? { transactionId } : {}),
    ...((TRANSACTION_GROUPS as readonly string[]).includes(group ?? "") ? { group: group as TransactionGroup } : {}),
  };
}
export function toQueryParams(filters: ParsedTransactionParams, options: { includePage?: boolean } = {}): URLSearchParams {
  const entries: [string, string | undefined][] = [
    ["q", filters.q], ["from", filters.from], ["to", filters.to], ["account", filters.accountId], ["status", filters.status],
    ["kind", filters.kind], ["direction", filters.direction], ["category", filters.uncategorized ? "none" : filters.categoryId],
    ["merchant", filters.merchantUnknown ? "none" : filters.merchantId], ["tag", filters.tag], ["event", filters.eventName],
    ["minAmount", filters.minAmountMinor], ["maxAmount", filters.maxAmountMinor],
    ["sort", filters.sort !== DEFAULT_SORT ? filters.sort : undefined], ["group", filters.group],
    ["page", options.includePage && filters.page ? String(filters.page) : undefined],
  ];
  return new URLSearchParams(entries.filter((pair): pair is [string, string] => pair[1] !== undefined));
}

type GroupRow = { category_id: string | null; merchant_id: string | null; posted_on: string; amount_minor: string; currency_code: string; kind: string; meaning: string | null };
export type GroupSummary = { count: number; totals: Record<string, string> };
export function groupKey(row: Pick<GroupRow, "category_id" | "merchant_id" | "posted_on" | "kind">, by: TransactionGroup): string {
  if (by === "month") return row.posted_on.slice(0, 7);
  if (by === "category" && row.kind === "transfer" && !row.category_id) return "transfer";
  return (by === "category" ? row.category_id : row.merchant_id) ?? "none";
}
export function addConverted(totals: Record<string, string>, row: Pick<GroupRow, "posted_on" | "amount_minor" | "currency_code">, book: RateBook) {
  const amount = BigInt(row.amount_minor), converted = book.convert(amount, row.currency_code, row.posted_on), currency = converted === null ? row.currency_code : book.currency;
  totals[currency] = (BigInt(totals[currency] ?? "0") + (converted ?? amount)).toString();
}
export function summarizeGroups(rows: GroupRow[], by: TransactionGroup, book: RateBook, all = false): Map<string, GroupSummary> {
  const groups = new Map<string, GroupSummary>();
  for (const row of rows) {
    const key = groupKey(row, by), group = groups.get(key) ?? { count: 0, totals: {} };
    group.count += 1;
    if (all || counts(row)) addConverted(group.totals, row, book);
    groups.set(key, group);
  }
  return groups;
}
export function orderByGroup<T extends Parameters<typeof groupKey>[0]>(rows: T[], by: TransactionGroup): T[] {
  const order = new Map<string, number>();
  for (const row of rows) { const key = groupKey(row, by); if (!order.has(key)) order.set(key, order.size); }
  return rows.map((row, index) => ({ row, index, group: order.get(groupKey(row, by))! }))
    .sort((a, b) => a.group - b.group || a.index - b.index).map(item => item.row);
}

type FlowRow = { posted_on: string; amount_minor: string; currency_code: string; kind: string };
type Sums = { in: bigint; out: bigint };
const MONTHS = 12;
const monthsBefore = (month: string, count: number) => { const date = new Date(dayTime(`${month}-01`)); date.setUTCMonth(date.getUTCMonth() - count); return date.toISOString().slice(0, 7); };
const lastDay = (month: string) => { const date = new Date(dayTime(`${month}-01`)); date.setUTCMonth(date.getUTCMonth() + 1, 0); return date.toISOString().slice(0, 10); };
const add = (sums: Sums, minor: bigint, kind: string) => { if (minor > 0n && kind !== "refund") sums.in += minor; else sums.out -= minor; };
const shown = (sums: Sums) => ({ in: sums.in.toString(), out: sums.out.toString() });
export function monthlyFlow(rows: FlowRow[], { today, from, to, book }: { today: string; from?: string; to?: string; book: RateBook }) {
  const thisMonth = today.slice(0, 7), wanted = (to ?? today).slice(0, 7);
  const last = wanted > thisMonth || wanted < monthsBefore(thisMonth, MONTHS - 1) ? wanted : thisMonth;
  const keys = Array.from({ length: MONTHS }, (_, index) => monthsBefore(last, MONTHS - 1 - index));
  const start = `${keys[0]}-01`, end = lastDay(last), first = from ?? (to ? undefined : start), final = to ?? (from ? undefined : end);
  const months = new Map(keys.map(key => [key, { in: 0n, out: 0n }])), totals: Sums = { in: 0n, out: 0n }, missing = new Set<string>();
  for (const row of rows) {
    const minor = book.total([[row.currency_code, BigInt(row.amount_minor)]], row.posted_on, missing), month = months.get(row.posted_on.slice(0, 7));
    if (month) add(month, minor, row.kind);
    if ((first && row.posted_on < first) || (final && row.posted_on > final)) continue;
    add(totals, minor, row.kind);
  }
  const month = from?.slice(0, 7);
  return {
    readFrom: from || to ? (from && from > start ? start : from) : start, readTo: from || to ? (to && to < end ? end : to) : end,
    months: [...months].map(([key, sums]) => ({ key, from: `${key}-01`, to: lastDay(key), ...shown(sums) })),
    totals: shown(totals), missing: [...missing], selected: month && from === `${month}-01` && to === lastDay(month) ? month : null,
  };
}

interface Filterable<Q> {
  eq(c: string, v: string): Q; neq(c: string, v: string): Q; gt(c: string, v: number | string): Q; gte(c: string, v: string): Q;
  lt(c: string, v: number | string): Q; lte(c: string, v: string): Q; ilike(c: string, p: string): Q; is(c: string, v: null): Q;
  contains(c: string, v: string): Q; or(f: string): Q;
}
const KINDS: Record<TransactionKind, string> = {
  ordinary: "and(kind.eq.ordinary,meaning.is.null),and(kind.eq.ordinary,meaning.eq.earned)", transfer: "kind.eq.transfer",
  refund: "kind.eq.refund,and(kind.eq.ordinary,meaning.eq.back)", unsure: "and(kind.eq.ordinary,meaning.eq.unsure)", neither: "and(kind.eq.ordinary,meaning.eq.neither)",
};
export const ledgerTable = (filters: ParsedTransactionParams): "transactions" => (filters.categoryId || filters.uncategorized ? "transaction_category_ledger" : "transactions") as "transactions";
export function scopeLedger<Q extends Filterable<Q>>(query: Q, filters: ParsedTransactionParams, date: "posted_on" | "counts_on" = "posted_on"): Q {
  let q = query;
  if (filters.q) q = q.ilike("description", containingText(filters.q));
  if (filters.tag) q = q.contains("tags", `{"${filters.tag.replace(/["\\]/g, "\\$&")}"}`);
  if (filters.eventName) q = q.eq("event_name", filters.eventName);
  if (filters.from) q = q.gte(date, filters.from);
  if (filters.to) q = q.lte(date, filters.to);
  if (filters.accountId) q = q.eq("account_id", filters.accountId);
  if (filters.status) q = q.eq("status", filters.status);
  if (filters.kind) q = q.or(KINDS[filters.kind]);
  else if (filters.direction) q = q.neq("kind", "transfer");
  if (filters.direction === "income") q = q.gt("amount_minor", 0);
  else if (filters.direction === "outflow") q = q.lt("amount_minor", 0);
  if (filters.categoryId) q = q.eq("category_id", filters.categoryId);
  else if (filters.uncategorized) q = filters.kind ? q.is("category_id", null) : needsCategory(q);
  if (filters.merchantId) q = q.eq("merchant_id", filters.merchantId);
  else if (filters.merchantUnknown) q = q.is("merchant_id", null);
  if (filters.minAmountMinor !== undefined) q = q.gte("amount_minor", filters.minAmountMinor);
  if (filters.maxAmountMinor !== undefined) q = q.lte("amount_minor", filters.maxAmountMinor);
  return q;
}

type SimilarRow = { id: string; version: number; description: string; category_id: string | null };
export async function similarRows(supabase: SupabaseClient, workspaceId: string, row: { id: string; description: string; category_id: string | null }) {
  const key = organizationDescriptionKey(row.description);
  if (key.length < 3 || !row.category_id) return { key, rows: [] as SimilarRow[] };
  const word = key.split(" ").reduce((longest, next) => next.length > longest.length ? next : longest);
  const { data, error } = await supabase.from("transactions").select("id, version, description, category_id").eq("workspace_id", workspaceId)
    .eq("status", "posted").eq("kind", "ordinary").neq("id", row.id).ilike("description", containingText(word)).limit(2000);
  if (error) throw error;
  return { key, rows: (data as SimilarRow[]).filter(other => other.category_id !== row.category_id && organizationDescriptionKey(other.description) === key) };
}
