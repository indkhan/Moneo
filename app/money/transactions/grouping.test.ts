import { expect, it } from "vitest";
import { rateBook } from "@/lib/finance/fx";
import { orderByGroup, summarizeGroups } from "./grouping";
import { describeChanges, describePatch, kindLabel, statusLabel } from "./labels";

const euros = rateBook([{ id: "r", from_currency: "USD", to_currency: "EUR", rate_text: "0.5", rate_date: "2026-01-01", source: "synthetic" }], "EUR");
const row = (category_id: string | null, amount_minor: string, currency_code = "EUR", posted_on = "2026-09-01") =>
  ({ category_id, merchant_id: null, posted_on, amount_minor, currency_code, kind: "ordinary", meaning: null });

it("adds each group up exactly in one currency beyond Number precision, and keeps apart what has no rate", () => {
  const groups = summarizeGroups([row("food", "-9007199254740993"), row("food", "-7"), row("food", "100", "USD"), row("food", "9", "CHF"), row(null, "5")], "category", euros);
  expect(groups.get("food")).toEqual({ count: 4, totals: { EUR: "-9007199254740950", CHF: "9" } });
  expect(groups.get("none")).toEqual({ count: 1, totals: { EUR: "5" } });
  expect([...summarizeGroups([row(null, "1", "EUR", "2026-08-31"), row(null, "2", "EUR", "2026-09-01")], "month", euros).keys()]).toEqual(["2026-08", "2026-09"]);
  expect(summarizeGroups([row(null, "1")], "merchant", euros).get("none")?.count).toBe(1);
});

it("keeps groups together in first-seen order without reordering inside a group", () => {
  const rows = [row("a", "1"), row("b", "2"), row("a", "3"), row(null, "4"), row("b", "5")];
  expect(orderByGroup(rows, "category").map(r => r.amount_minor)).toEqual(["1", "3", "2", "5", "4"]);
});

it("humanizes ledger keys and correction history", () => {
  expect(statusLabel("posted")).toBe("Posted");
  expect(kindLabel("ordinary")).toBe("Regular");
  const names = { categories: { c1: "Groceries", c2: "Dining" }, merchants: { m1: "Cafe" } };
  expect(describeChanges({ category_id: "c1", note: null, version: 1 }, { category_id: "c2", note: "lunch", version: 2, operation: "metadata" }, names))
    .toEqual(["Category: Groceries → Dining", "Note: None → lunch"]);
  expect(describeChanges({ merchant_id: null, tags: [] }, { merchant_id: "m1", tags: ["trip"] }, names)).toEqual(["Merchant: Unknown merchant → Cafe", "Tags: None → trip"]);
  expect(describePatch({ tags: ["qa"], category_id: null }, names)).toBe("Category set to Uncategorized · Tags set to qa");
});

it("keeps moves and money that does not count out of a group's total", () => {
  const rows = [row("food", "-1000"), { ...row(null, "-20000"), kind: "transfer" }, { ...row("food", "42000"), meaning: "unsure" }];
  expect(Object.fromEntries(summarizeGroups(rows, "category", euros))).toEqual({ food: { count: 2, totals: { EUR: "-1000" } }, transfer: { count: 1, totals: {} } });
});
