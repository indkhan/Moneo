import { describe, expect, it } from "vitest";
import { rateBook } from "./fx";
import { budgetProgress, inPlanCurrency, monthPrefix, nextMonthStart, spendingForCategory, type SpendingPlanTransaction } from "./spending-plans";

const MONTH = "2026-09";
const CATEGORY = "groceries";
const EUR = "EUR";

it("provides a full date for the next month, including year rollover", () => {
  expect(nextMonthStart("2026-09")).toBe("2026-10-01");
  expect(nextMonthStart("2026-12")).toBe("2027-01-01");
});

function row(partial: Partial<SpendingPlanTransaction> & { amountMinor: bigint }): SpendingPlanTransaction {
  return {
    currencyCode: EUR,
    status: "posted",
    kind: "ordinary",
    categoryId: CATEGORY,
    postedOn: `${MONTH}-10`,
    ...partial,
  };
}

describe("monthly category spending", () => {
  it("does not treat unresolved source transfers as category spending", () => {
    expect(spendingForCategory([row({ amountMinor: -4000n }), row({ amountMinor: -10000n, reviewReasons: ["source_transfer"] })], CATEGORY, EUR, MONTH)).toBe(4000n);
  });
  it("attributes linked refunds to the purchase category while retaining their posting currency", () => {
    const transactions = [row({ amountMinor: -4000n }), row({ amountMinor: 1000n, kind: "refund", currencyCode: "USD", categoryId: null, refundOfCategoryId: CATEGORY, refundOfCurrencyCode: EUR })];
    expect(spendingForCategory(transactions, CATEGORY, EUR, MONTH)).toBe(4000n);
    expect(spendingForCategory(transactions, CATEGORY, "USD", MONTH)).toBe(-1000n);
  });

  it("uses Berlin calendar months at UTC month boundaries", () => {
    expect(monthPrefix(new Date("2026-03-31T22:30:00Z"), "Europe/Berlin")).toBe("2026-04");
    expect(monthPrefix(new Date("2026-10-31T23:30:00Z"), "Europe/Berlin")).toBe("2026-11");
  });
  it("nets posted ordinary expenses with linked refunds and excludes transfers, pending, income and other months", () => {
    const transactions = [
      row({ amountMinor: -4000n }),
      row({ amountMinor: -1500n, categoryId: "other" }),
      row({ amountMinor: 10000n }),
      row({ amountMinor: -99999n, status: "pending" }),
      row({ amountMinor: -99999n, kind: "transfer" }),
      row({ amountMinor: -99999n, postedOn: "2026-08-31" }),
      row({ amountMinor: -99999n, currencyCode: "USD" }),
      row({ amountMinor: 1000n, kind: "refund", categoryId: null, refundOfCategoryId: CATEGORY, refundOfCurrencyCode: EUR }),
      row({ amountMinor: 5000n, kind: "refund", categoryId: null, refundOfCategoryId: "other", refundOfCurrencyCode: EUR }),
    ];
    expect(spendingForCategory(transactions, CATEGORY, EUR, MONTH)).toBe(3000n);
  });

  it("keeps large minor-unit totals exact without floats", () => {
    const transactions = [row({ amountMinor: -9007199254740993n }), row({ amountMinor: 7n, kind: "refund", categoryId: null, refundOfCategoryId: CATEGORY, refundOfCurrencyCode: EUR })];
    expect(spendingForCategory(transactions, CATEGORY, EUR, MONTH)).toBe(9007199254740986n);
  });
});

it("counts a purchase abroad against a limit at its day's rate, and won't call a limit safe while one has no rate", () => {
  const book = rateBook([{ id: "r", from_currency: "USD", to_currency: EUR, rate_text: "0.9", rate_date: `${MONTH}-01`, source: "synthetic" }], EUR);
  const abroad = row({ amountMinor: -1000n, currencyCode: "USD" }), unknown = row({ amountMinor: -500n, currencyCode: "CHF" });
  expect(budgetProgress(inPlanCurrency([row({ amountMinor: -4000n }), abroad], book), CATEGORY, EUR, MONTH, 10000n)).toMatchObject({ spentMinor: 4900n, remainingMinor: 5100n });
  expect(budgetProgress(inPlanCurrency([abroad, unknown], book), CATEGORY, EUR, MONTH, 10000n)).toMatchObject({ spentMinor: 900n, remainingMinor: null, partial: true });
});
