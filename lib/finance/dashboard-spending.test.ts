import { expect, it } from "vitest";
import { summarizeSpending, type SpendingRow } from "@/lib/finance/dashboard-spending";

const row = (id: string, posted_on: string, amount_minor: string, extra: Partial<SpendingRow> = {}): SpendingRow => ({
  id, account_id: "a", posted_on, amount_minor, currency_code: "EUR", status: "posted", kind: "ordinary", review_reasons: [], category_id: "food", merchant_id: "shop", ...extra });

it("compares month-to-date with the same days last month and ranks categories from reported totals", () => {
  const summary = summarizeSpending([
    row("1", "2026-03-31", "-500"),
    row("2", "2026-02-28", "-300"),
    row("3", "2026-02-27", "-100", { category_id: null, merchant_id: null }),
    row("4", "2026-03-02", "-200", { category_id: "rent", merchant_id: "landlord" }),
    row("5", "2026-03-03", "150", { kind: "refund" }),
    row("6", "2026-03-04", "-999", { status: "pending" }),
    row("7", "2026-03-05", "-999", { kind: "transfer" }),
    row("8", "2026-03-06", "-50", { currency_code: "USD", merchant_id: "abroad" }),
    row("9", "2025-10-01", "-70"),
  ], [], "EUR", "2026-03-31");
  expect(summary.thisMonth).toMatchObject({ spendingMinor: 550n, partial: true });
  expect(summary.lastMonthToDate).toMatchObject({ from: "2026-02-01", to: "2026-02-28", spendingMinor: 400n, partial: false });
  expect(summary.categories.map(group => [group.id, group.spendingMinor])).toEqual([["food", 350n], ["rent", 200n]]);
});

it("counts only your €30 slice of a split dinner and none of the confirmed payback as income", () => {
  const person = (id: string, parent: string, amount: string, personId: string): SpendingRow =>
    row(id, "2026-03-05", amount, { parent_transaction_id: parent, kind: "transfer", category_id: null, person_id: personId });
  const summary = summarizeSpending([
    row("me", "2026-03-05", "-3000", { parent_transaction_id: "dinner" }),
    person("ali-share", "dinner", "-3000", "ali"),
    person("sara-share", "dinner", "-3000", "sara"),
    { ...person("ali-payback", "ali-pay", "3000", "ali"), posted_on: "2026-03-09" },
  ], [], "EUR", "2026-03-31");
  expect(summary.thisMonth).toMatchObject({ spendingMinor: 3000n, incomeMinor: 0n, partial: false });
  expect(summary.categories.map(group => [group.id, group.spendingMinor])).toEqual([["food", 3000n]]);
});

it("leaves income and transfers out of what was spent", () => {
  const summary = summarizeSpending([
    row("1", "2026-03-01", "300000", { category_id: "salary", merchant_id: "employer" }),
    row("3", "2026-03-11", "90000", { kind: "transfer", category_id: null, merchant_id: null }),
    row("4", "2026-03-12", "-2000"),
    row("5", "2026-02-01", "300000", { category_id: "salary", merchant_id: "employer" }),
  ], [], "EUR", "2026-03-31");
  expect(summary.thisMonth).toMatchObject({ incomeMinor: 300000n, spendingMinor: 2000n });
  expect(summary.lastMonthToDate).toMatchObject({ incomeMinor: 300000n, spendingMinor: 0n });
  expect(summary.categories).toEqual([{ id: "food", spendingMinor: 2000n }]);
});

it("still names the categories when a month brought more back than it cost", () => {
  const summary = summarizeSpending([row("1", "2026-03-01", "-1000"), row("2", "2026-03-02", "5000", { kind: "refund", category_id: "clothes" })], [], "EUR", "2026-03-31");
  expect(summary.thisMonth.spendingMinor).toBe(-4000n);
  expect(summary.categories).toEqual([{ id: "food", spendingMinor: 1000n }, { id: "clothes", spendingMinor: -5000n }]);
});
