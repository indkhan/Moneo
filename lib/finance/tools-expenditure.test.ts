import { expect, it } from "vitest";
import { cashflow, searchTransactions } from "./tools";
import type { FinanceContext } from "./finance-context";

const account = "00000000-0000-4000-8000-000000000001";
const rows = [{ id: "eur", parent_transaction_id: "eur", account_id: account, posted_on: "2026-10-07", amount_minor: "-100", currency_code: "EUR", status: "posted", kind: "ordinary", review_reasons: [], version: 0 }, { id: "usd", parent_transaction_id: "usd", account_id: account, posted_on: "2026-10-07", amount_minor: "-101", currency_code: "USD", status: "posted", kind: "ordinary", review_reasons: [], version: 2 }];
function context(rates = [{ id: "dated-rate", from_currency: "USD", to_currency: "EUR", rate_text: "0.905", rate_date: "2026-10-07", source: "synthetic" }]) {
  const calls: unknown[][] = [];
  const supabase = { rpc: async () => ({ data: rates, error: null }), from: () => {
    let accountIds: string[] | undefined;
    const query = { select: () => query, eq: () => query, gte: () => query, lte: () => query, order: () => query, in: (key: string, values: string[]) => { calls.push([key, values]); accountIds = values; return query; }, range: async () => ({ data: rows.filter(row => !accountIds || accountIds.includes(row.account_id)), error: null }) };
    return query;
  } };
  return { value: { supabase, workspace: { id: "synthetic-workspace", display_currency: "EUR" } } as unknown as FinanceContext, calls };
}
const period = { from: "2026-10-01", to: "2026-10-07", currencyCode: "EUR" };
it("keeps unspecified currency accounting unchanged and enables explicit exact base reporting", async () => {
  const fixture = context();
  expect(await cashflow(period, fixture.value, false)).toMatchObject({ unavailable: "Some transactions require currency conversion" });
  const result = await cashflow({ ...period, view: "base" }, fixture.value, false);
  expect(result).toMatchObject({ spendingMinor: "191", conversionCoverage: { status: "complete" }, reporting: { postings: [{ id: "eur" }, { id: "usd", version: 2, rate: { ids: ["dated-rate"] } }] }, sourceCoverage: { financialCompleteness: "unknown", exclusions: { currency: 0 } } });
  expect(result.sourceCoverage.scope).not.toHaveProperty("currencyCode");
});
it("returns explicit incomplete reporting and original subtotals when dated evidence is missing", async () => {
  expect(await cashflow({ ...period, view: "base" }, context([]).value, false)).toMatchObject({ unavailable: expect.any(String), reporting: { totals: null, availableTotals: { spendingMinor: "100" }, perCurrency: { USD: { spendingMinor: "101" } } }, conversionCoverage: { missingRateCount: 1 } });
  expect(await cashflow({ ...period, view: "original" }, context([]).value, false)).toMatchObject({ spendingMinor: "100", reporting: { view: "original", perCurrency: { USD: { spendingMinor: "101" } } } });
});
const dinnerRows = [
  { id: "me", parent_transaction_id: "dinner", account_id: account, posted_on: "2026-10-05", amount_minor: "-3000", currency_code: "EUR", status: "posted", kind: "ordinary", review_reasons: [], version: 1, person_id: null },
  { id: "ali-share", parent_transaction_id: "dinner", account_id: account, posted_on: "2026-10-05", amount_minor: "-3000", currency_code: "EUR", status: "posted", kind: "transfer", review_reasons: [], version: 1, person_id: "ali" },
  { id: "sara-share", parent_transaction_id: "dinner", account_id: account, posted_on: "2026-10-05", amount_minor: "-3000", currency_code: "EUR", status: "posted", kind: "transfer", review_reasons: [], version: 1, person_id: "sara" },
  { id: "ali-payback", parent_transaction_id: "ali-pay", account_id: account, posted_on: "2026-10-06", amount_minor: "3000", currency_code: "EUR", status: "posted", kind: "transfer", review_reasons: [], version: 1, person_id: "ali" },
];
function dinnerContext() {
  const supabase = { rpc: async () => ({ data: [], error: null }), from: (table: string) => {
    const query = { select: () => query, eq: () => query, gte: () => query, lte: () => query, order: () => query, in: () => query,
      range: async () => ({ data: table === "effective_transactions" ? dinnerRows : [], error: null }),
      then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }) };
    return query;
  } };
  return { supabase, workspace: { id: "synthetic-workspace", display_currency: "EUR" } } as unknown as FinanceContext;
}
it("reports a split dinner as €30 spending and its confirmed payback as €0 income", async () => {
  expect(await cashflow({ from: "2026-10-01", to: "2026-10-31", currencyCode: "EUR", view: "base" }, dinnerContext(), false))
    .toMatchObject({ spendingMinor: "3000", incomeMinor: "0", conversionCoverage: { status: "complete" } });
  expect(await cashflow({ from: "2026-10-01", to: "2026-10-31", currencyCode: "EUR" }, dinnerContext(), false))
    .toMatchObject({ spendingMinor: "3000", incomeMinor: "0" });
});

it("marks a split purchase as your slice and a confirmed payback as a transfer in search", async () => {
  const parents = [
    { id: "dinner", account_id: account, category_id: null, merchant_id: null, posted_on: "2026-10-05", description: "Dinner", amount_minor: "-9000", currency_code: "EUR", status: "posted", kind: "ordinary", review_reasons: [], version: 1 },
    { id: "ali-pay", account_id: account, category_id: null, merchant_id: null, posted_on: "2026-10-06", description: "Ali pays", amount_minor: "3000", currency_code: "EUR", status: "posted", kind: "ordinary", review_reasons: [], version: 1 },
  ];
  const pendingRow = { id: "sara-pay", parent_transaction_id: "sara-pay", account_id: account, posted_on: "2026-10-07", amount_minor: "3000", currency_code: "EUR", status: "posted", kind: "ordinary", review_reasons: ["shared_payback"], category_id: null, merchant_id: null, version: 0, person_id: null, refund_of_id: null };
  const supabase = {
    rpc: async () => ({ data: [], error: null }),
    from: (table: string) => {
      const query = { select: () => query, eq: () => query, gte: () => query, lte: () => query, or: () => query, ilike: () => query, in: () => query, order: () => query,
        limit: async () => ({ data: parents, error: null }),
        range: async () => ({ data: table === "effective_transactions" ? [...dinnerRows, pendingRow] : [], error: null }) };
      return query;
    },
  };
  const context = { supabase, workspace: { id: "synthetic-workspace", display_currency: "EUR", timezone: "UTC" }, settings: { ai_data_scopes: [] } } as unknown as FinanceContext;
  const found = await searchTransactions({ query: "dinner" }, context);
  const byId = new Map(found.map(row => [row.id, row]));
  expect(byId.get("dinner")).toMatchObject({ confirmedSpending: true, financialKind: "ordinary" });
  expect(byId.get("dinner")?.effectiveRows.filter(component => component.person_id).map(component => component.person_id)).toEqual(["ali", "sara"]);
  expect(byId.get("ali-pay")).toMatchObject({ confirmedSpending: false, financialKind: "transfer" });
});

it("preserves account filter scope in both the database query and source coverage", async () => {
  const fixture = context();
  expect(await cashflow({ ...period, view: "base", accountIds: [account] }, fixture.value, false)).toMatchObject({ sourceCoverage: { scope: { accountIds: [account], accountScope: "selected_accounts" } } });
  expect(fixture.calls).toContainEqual(["account_id", [account]]);
});
