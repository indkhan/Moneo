import { dayTime } from "@/lib/finance/calendar";
import type { LimitIdea } from "@/lib/finance/finding";
import { formatMoney } from "@/lib/finance/format";
import { minorDigits } from "@/lib/finance/fx";
import { median, reviewed, type LedgerRow } from "@/lib/finance/ledger-rows";

const MOST = 3, MONTHS = 3;

function monthsBefore(today: string, count: number) {
  const date = new Date(dayTime(`${today.slice(0, 7)}-01`));
  date.setUTCMonth(date.getUTCMonth() - count);
  return date.toISOString().slice(0, 7);
}

export function limitIdeas(rows: LedgerRow[], categories: Map<string, string>, existing: { categoryId: string; currencyCode: string }[], today: string, locale?: string): LimitIdea[] {
  const months = Array.from({ length: MONTHS }, (_, index) => monthsBefore(today, MONTHS - index));
  const limited = new Set(existing.map(plan => `${plan.categoryId}|${plan.currencyCode}`));
  const spent = Map.groupBy(rows.filter(row => reviewed(row) && row.categoryId && months.includes(row.date.slice(0, 7))), row => `${row.categoryId}|${row.currency}`);
  return [...spent].flatMap(([key, group]): LimitIdea[] => {
    const [first] = group, categoryId = first?.categoryId;
    if (!first || !categoryId || limited.has(key)) return [];
    const { currency } = first, unit = 10n ** BigInt(minorDigits(currency)), values = months.map(month => group.filter(row => row.date.startsWith(month)).reduce((sum, row) => sum - row.amountMinor, 0n));
    const typical = median(values), step = (typical >= 1000n * unit ? 50n : 10n) * unit, limit = (typical + step - 1n) / step * step, name = categories.get(categoryId) ?? "Category";
    if (typical < step || values.filter(value => value > 0n).length < 2) return [];
    return [{ kind: "budget", conflictKey: `budget:${key.replace("|", ":")}`, title: `Limit ${name} to ${formatMoney(limit, currency, locale)} a month?`, detail: "What you usually spend",
      evidence: { facts: months.map((label, index) => ({ label, value: formatMoney(values[index] ?? 0n, currency, locale) })), transactions: [], links: [{ label: name, href: `/money/transactions?category=${categoryId}&from=${months[0]}-01` }] },
      payload: { categoryId, currencyCode: currency, limitMinor: limit.toString() }, confidence: values.every(value => value > 0n) ? 75 : 55 }];
  }).sort((a, b) => Number(BigInt(b.payload.limitMinor) - BigInt(a.payload.limitMinor))).slice(0, MOST);
}
