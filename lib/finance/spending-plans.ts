import { datePart } from "./calendar";
import type { RateBook } from "./fx";
import { sourceCoverageNeedsReview, type SourceCoverage } from "./source-coverage";

export type SpendingPlanTransaction = {
  amountMinor: bigint;
  currencyCode: string;
  status: string;
  kind: string;
  reviewReasons?: string[];
  categoryId: string | null;
  postedOn: string;
  refundOfCategoryId?: string | null;
  refundOfCurrencyCode?: string | null;
};

export function monthPrefix(today: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(today);
  return `${datePart(parts, "year")}-${datePart(parts, "month")}`;
}

export function nextMonthStart(month: string): string {
  const [year = NaN, mon = NaN] = month.split("-").map(Number);
  return new Date(Date.UTC(year, mon, 1)).toISOString().slice(0, 10);
}

export function inPlanCurrency<Row extends SpendingPlanTransaction>(transactions: Row[], book: RateBook): Row[] {
  return transactions.map(row => {
    if (row.currencyCode === book.currency) return row;
    const amountMinor = book.convert(row.amountMinor, row.currencyCode, row.postedOn);
    return amountMinor === null ? row : { ...row, amountMinor, currencyCode: book.currency };
  });
}

function withoutRate(transactions: SpendingPlanTransaction[], categoryId: string, currency: string, month: string) {
  return transactions.find(row => row.status === "posted" && row.kind !== "transfer" && row.currencyCode !== currency && row.postedOn.startsWith(month)
    && (row.kind === "refund" && row.refundOfCategoryId !== undefined ? row.refundOfCategoryId : row.categoryId) === categoryId)?.currencyCode;
}

export function spendingForCategory(
  transactions: SpendingPlanTransaction[],
  categoryId: string,
  currencyCode: string,
  month: string,
): bigint {
  let spent = 0n;
  for (const transaction of transactions) {
    if (transaction.status !== "posted") continue;
    if (transaction.reviewReasons?.length) continue;
    if (transaction.kind === "transfer") continue;
    if (!transaction.postedOn.startsWith(month)) continue;
    if (transaction.kind === "refund") {
      const linked = transaction.refundOfCategoryId !== undefined;
      const effectiveCategory = linked ? transaction.refundOfCategoryId : transaction.categoryId;
      const effectiveCurrency = transaction.currencyCode;
      if (effectiveCategory !== categoryId || effectiveCurrency !== currencyCode) continue;
      if (transaction.amountMinor <= 0n) continue;
      spent -= transaction.amountMinor;
    } else {
      if (transaction.categoryId !== categoryId) continue;
      if (transaction.currencyCode !== currencyCode) continue;
      if (transaction.amountMinor >= 0n) continue;
      spent += -transaction.amountMinor;
    }
  }
  return spent;
}

function classificationNeedsReview(transactions: SpendingPlanTransaction[], categoryId: string, currency: string, month: string): boolean {
  return transactions.some(item => {
    if (item.status !== "posted" || !item.reviewReasons?.length || item.currencyCode !== currency || !item.postedOn.startsWith(month)) return false;
    const category = item.kind === "refund" && item.refundOfCategoryId !== undefined ? item.refundOfCategoryId : item.categoryId;
    return category === null || category === categoryId;
  });
}

export function budgetProgress(transactions: SpendingPlanTransaction[], categoryId: string, currency: string, month: string, limit: bigint | null, rollover?: { startsMonth: string | null; history: MonthlyLimit[] }, sourceCoverage?: SourceCoverage) {
  const spentMinor = spendingForCategory(transactions, categoryId, currency, month);
  const rolloverResult = rollover && limit !== null ? rollover.startsMonth ? rolloverBudget(transactions, categoryId, currency, rollover.startsMonth, month, limit, rollover.history) : { status: "unavailable" as const, reason: "history" as const, missingInput: "Rollover start month is missing" } : null;
  const classificationPartial = classificationNeedsReview(transactions, categoryId, currency, month);
  const unconverted = withoutRate(transactions, categoryId, currency, month);
  const sourcePartial = sourceCoverage && sourceCoverageNeedsReview(sourceCoverage);
  const limitation = limit === null ? "Historical target unavailable" : rolloverResult?.status === "unavailable" ? rolloverResult.missingInput : classificationPartial ? "Current-month financial classification needs review" : unconverted ? `No exchange rate for ${unconverted}` : sourcePartial ? "Source observations or import coverage need review" : null;
  const carriedMinor = rollover ? rolloverResult?.status === "available" ? rolloverResult.carriedMinor : null : 0n;
  const allowanceMinor = rollover ? rolloverResult?.status === "available" ? rolloverResult.allowanceMinor : null : limit;
  const remainingMinor = limitation === null && allowanceMinor !== null ? allowanceMinor - spentMinor : null;
  return { spentMinor, carriedMinor, allowanceMinor, remainingMinor, overLimit: remainingMinor === null ? null : remainingMinor < 0n, partial: limitation !== null, limitation, rolloverResult,
    classificationPartial: classificationPartial || rolloverResult?.status === "unavailable" && rolloverResult.reason === "classification", sourcePartial: Boolean(sourcePartial),
    ...(sourceCoverage ? { sourceCoverage, remainderBasis: "accepted_records" as const } : {}) };
}

export type MonthlyLimit = { effective_month: string; limit_minor: string; enabled: boolean; version: number };
export function rolloverBudget(transactions: SpendingPlanTransaction[], categoryId: string, currency: string, startsMonth: string, month: string, currentLimit: bigint, history: MonthlyLimit[]):
  | { status: "unavailable"; missingInput: string; reason: "classification" | "history" }
  | { status: "available"; carriedMinor: bigint; allowanceMinor: bigint; spentMinor: bigint; remainingMinor: bigint } {
  if (![startsMonth, month].every(value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value))) throw new Error("Invalid budget month");
  const monthIndex = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
  const elapsed = monthIndex(month) - monthIndex(startsMonth);
  if (elapsed > 120) return { status: "unavailable", reason: "history", missingInput: "Rollover exceeds the supported ten-year history; choose a later start month" };
  let carriedMinor = 0n;
  const ordered = [...history].sort((a, b) => a.effective_month.localeCompare(b.effective_month) || a.version - b.version);
  for (let offset = 0; offset < elapsed; offset++) {
    const index = monthIndex(startsMonth) + offset;
    const previous = `${Math.floor(index / 12).toString().padStart(4, "0")}-${(index % 12 + 1).toString().padStart(2, "0")}`;
    const known = ordered.filter(item => item.effective_month.slice(0, 7) <= previous).at(-1);
    if (!known) return { status: "unavailable", reason: "history", missingInput: `No recorded budget target for ${previous}; choose a supported rollover start month` };
    if (classificationNeedsReview(transactions, categoryId, currency, previous)) return { status: "unavailable", reason: "classification", missingInput: `Financial classification needs review in ${previous}` };
    if (!known.enabled) { carriedMinor = 0n; continue; }
    carriedMinor += BigInt(known.limit_minor) - spendingForCategory(transactions, categoryId, currency, previous);
  }
  if (classificationNeedsReview(transactions, categoryId, currency, month)) return { status: "unavailable", reason: "classification", missingInput: "Current-month financial classification needs review" };
  const spentMinor = spendingForCategory(transactions, categoryId, currency, month);
  const allowanceMinor = currentLimit + carriedMinor;
  return { status: "available", carriedMinor, allowanceMinor, spentMinor, remainingMinor: allowanceMinor - spentMinor };
}
