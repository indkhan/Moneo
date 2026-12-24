import { expect, it } from "vitest";
import type { SpendingRow } from "./dashboard-spending";
import { summarizeMonth } from "./month-spending";

const row = (posted_on: string, amount_minor: string, category_id: string | null, merchant_id: string | null = null) => ({ id: `${posted_on}${amount_minor}`, posted_on, amount_minor, currency_code: "EUR", status: "posted", kind: "ordinary", category_id, merchant_id, review_reasons: [], refund_of_id: null }) as unknown as SpendingRow;
const rows = [row("2026-11-02", "-4000", "food"), row("2026-11-28", "-6000", "rent"), row("2026-12-01", "-1000", "food", "rewe"), row("2026-12-03", "-2500", "rent"), row("2026-12-03", "-500", "food", "rewe"), row("2026-12-04", "300000", null, "work")];

it("compares a running month with the same day last month, not with all of it", () => {
  const month = summarizeMonth(rows, [], "EUR", "2026-12", "2026-12-04");
  expect(month.total).toMatchObject({ spendingMinor: 4000n, incomeMinor: 300000n });
  expect(month.pace).toEqual(["1000", "1000", "4000", "4000"]);
  expect(month.beforeSoFarMinor).toBe(4000n);
  expect(month.before.at(-1)).toBe("10000");
});

it("ranks categories and shops by what was spent and keeps income apart", () => {
  const month = summarizeMonth(rows, [], "EUR", "2026-12", "2026-12-04");
  expect(month.categories).toEqual([{ id: "rent", minor: 2500n, count: 1 }, { id: "food", minor: 1500n, count: 2 }]);
  expect(month.merchants.find(group => group.id === "rewe")).toEqual({ id: "rewe", minor: 1500n, count: 2 });
  expect(month.sources).toEqual([{ id: "work", minor: 300000n, count: 1 }]);
});
