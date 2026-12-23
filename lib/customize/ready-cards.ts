import type { Place } from "./document";

type ReadyCard = { title: string; place: Place; rows: number; queries: { name: string; source: string; input: Record<string, unknown> }[]; params?: Record<string, unknown>[]; preset: string; config: Record<string, unknown> };

const month = { kind: "month", name: "month" };
const thisMonth = { from: "@param:month.from", to: "@param:month.to" };
const ranked = (groupBy: string) => ({ name: "spending", source: "investigate", input: { version: 1, period: thisMonth, metric: "spending", groupBy: [groupBy], sort: "current-desc", page: { size: 10 } } });

export const READY_CARDS = {
  bills: { title: "Bills and income", place: "right", rows: 6, queries: [{ name: "bills", source: "recurring", input: {} }], preset: "list", config: { rows: "bills.schedules", primary: "name", secondary: "next", trailing: "amount" } },
  categories: { title: "Spending by category", place: "left", rows: 6, queries: [ranked("category")], params: [month], preset: "bar_list", config: { rows: "spending.groups", label: "dimensions.categoryName", value: "currentFormatted", amount: "currentMinor" } },
  merchants: { title: "Spending by merchant", place: "right", rows: 6, queries: [ranked("merchant")], params: [month], preset: "bar_list", config: { rows: "spending.groups", label: "dimensions.merchantName", value: "currentFormatted", amount: "currentMinor" } },
  worth: { title: "Net worth over time", place: "wide", rows: 5, queries: [{ name: "worth", source: "net_worth", input: { days: 90 } }], preset: "trend", config: { rows: "worth.trend", label: "date", amount: "amountMinor", kind: "area", headline: "worth.amountFormatted" } },
  accounts: { title: "Account balances", place: "left", rows: 5, queries: [{ name: "balances", source: "balances", input: {} }], preset: "list", config: { rows: "balances", primary: "name", secondary: "type", trailing: "balance.amount_formatted" } },
  latest: { title: "Latest payments", place: "left", rows: 6, queries: [{ name: "latest", source: "transactions", input: { limit: 12 } }], preset: "list", config: { rows: "latest", primary: "description", secondary: "posted_on", trailing: "amount_formatted" } },
} as const satisfies Record<string, ReadyCard>;
export type ReadyCardId = keyof typeof READY_CARDS;
export const READY_CARD_IDS = Object.keys(READY_CARDS) as [ReadyCardId, ...ReadyCardId[]];
