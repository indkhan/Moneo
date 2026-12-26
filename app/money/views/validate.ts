import { DEFAULT_SORT, TRANSACTION_SORTS, normalizeEventName, normalizeTag, isTransactionKind, parseMinorUnits, type ParsedTransactionParams, type TransactionKind, type TransactionSort } from "../transactions/filters";
import { isCalendarDate } from "@/lib/finance/calendar";

type SavedViewFilters = Omit<ParsedTransactionParams, "sort" | "page" | "transactionId" | "group"> & { sort?: TransactionSort };
export type SaveInput = Partial<Record<"q" | "from" | "to" | "account" | "status" | "kind" | "direction" | "category" | "merchant" | "tag" | "event" | "minAmount" | "maxAmount" | "sort", string>>;

const UUID = /^[0-9a-f-]{36}$/i;
const trim = (value: unknown) => typeof value === "string" ? value.trim() || undefined : undefined;
const check = <T>(value: T | undefined, ok: boolean, message: string): T => { if (!ok || value === undefined) throw new Error(message); return value; };

export const parseViewId = (raw: unknown) => { const text = trim(raw); return text && UUID.test(text) ? text : null; };
export const parseViewName = (raw: unknown) => { const text = trim(raw); return text && text.length <= 80 ? text : null; };

export function savedViewToParams(saved: SavedViewFilters): ParsedTransactionParams {
  const { accountId, categoryId, uncategorized, merchantId, merchantUnknown, sort, ...rest } = saved;
  return { ...rest, ...(accountId ? { accountId } : {}), ...(uncategorized ? { uncategorized } : categoryId ? { categoryId } : {}),
    ...(merchantUnknown ? { merchantUnknown } : merchantId ? { merchantId } : {}), sort: sort ?? DEFAULT_SORT };
}

export function buildSavedFilters(input: SaveInput): SavedViewFilters {
  const filters: SavedViewFilters = {};
  const q = trim(input.q)?.slice(0, 200);
  if (q) filters.q = q;
  const from = trim(input.from), to = trim(input.to), account = trim(input.account);
  if (from) filters.from = check(from, isCalendarDate(from), "Invalid from date");
  if (to) filters.to = check(to, isCalendarDate(to), "Invalid to date");
  if (account) filters.accountId = check(account, UUID.test(account), "Invalid account");
  const status = trim(input.status), kind = trim(input.kind), direction = trim(input.direction);
  if (status) filters.status = check(status as "posted" | "pending", status === "posted" || status === "pending", "Invalid status");
  if (kind) filters.kind = check(kind as TransactionKind, isTransactionKind(kind), "Invalid type");
  if (direction) filters.direction = check(direction as "income" | "outflow", direction === "income" || direction === "outflow", "Invalid direction");
  const category = trim(input.category), merchant = trim(input.merchant);
  if (category) { if (category === "none") filters.uncategorized = true; else filters.categoryId = check(category, UUID.test(category), "Invalid category"); }
  if (merchant) { if (merchant === "none") filters.merchantUnknown = true; else filters.merchantId = check(merchant, UUID.test(merchant), "Invalid merchant"); }
  const tag = trim(input.tag), event = trim(input.event), minAmount = trim(input.minAmount), maxAmount = trim(input.maxAmount), sort = trim(input.sort);
  if (tag) filters.tag = check(normalizeTag(tag), true, "Invalid tag");
  if (event) filters.eventName = check(normalizeEventName(event), true, "Invalid event");
  if (minAmount) filters.minAmountMinor = check(parseMinorUnits(minAmount), true, "Invalid minimum amount");
  if (maxAmount) filters.maxAmountMinor = check(parseMinorUnits(maxAmount), true, "Invalid maximum amount");
  if (sort) { check(sort, (TRANSACTION_SORTS as readonly string[]).includes(sort), "Invalid sort"); if (sort !== DEFAULT_SORT) filters.sort = sort as TransactionSort; }
  return filters;
}

export function invalidStoredViewScope(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "Saved view filters are invalid, so its results are hidden. Repair or delete this view.";
  const input = raw as Record<string, unknown>;
  if ("tag" in input && normalizeTag(input.tag) === undefined) return "Saved view has an invalid tag filter (1–40 characters), so its results are hidden. Repair or delete this view.";
  if ("eventName" in input && normalizeEventName(input.eventName) === undefined) return "Saved view has an invalid spending-group filter (1–120 characters), so its results are hidden. Repair or delete this view.";
  return null;
}

export function parseStoredFilters(raw: unknown): SavedViewFilters {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const input = raw as Record<string, unknown>, filters: SavedViewFilters = {};
  const q = trim(input.q)?.slice(0, 200);
  if (q) filters.q = q;
  if (typeof input.from === "string" && isCalendarDate(input.from)) filters.from = input.from;
  if (typeof input.to === "string" && isCalendarDate(input.to)) filters.to = input.to;
  if (typeof input.accountId === "string" && UUID.test(input.accountId)) filters.accountId = input.accountId;
  if (input.status === "posted" || input.status === "pending") filters.status = input.status;
  if (isTransactionKind(input.kind)) filters.kind = input.kind;
  if (input.direction === "income" || input.direction === "outflow") filters.direction = input.direction;
  if (input.uncategorized === true) filters.uncategorized = true;
  else if (typeof input.categoryId === "string" && UUID.test(input.categoryId)) filters.categoryId = input.categoryId;
  if (input.merchantUnknown === true) filters.merchantUnknown = true;
  else if (typeof input.merchantId === "string" && UUID.test(input.merchantId)) filters.merchantId = input.merchantId;
  const tag = normalizeTag(input.tag), event = normalizeEventName(input.eventName);
  if (tag) filters.tag = tag;
  if (event) filters.eventName = event;
  const min = typeof input.minAmountMinor === "string" ? parseMinorUnits(input.minAmountMinor) : undefined;
  const max = typeof input.maxAmountMinor === "string" ? parseMinorUnits(input.maxAmountMinor) : undefined;
  if (min !== undefined) filters.minAmountMinor = min;
  if (max !== undefined) filters.maxAmountMinor = max;
  if (typeof input.sort === "string" && (TRANSACTION_SORTS as readonly string[]).includes(input.sort) && input.sort !== DEFAULT_SORT) filters.sort = input.sort as TransactionSort;
  return filters;
}
