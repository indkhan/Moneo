import { describe, expect, it } from "vitest";
import type { SharedExpenseShare, SharedPaybackReview } from "@/lib/finance/shared-expense-types";
import { buildPeopleSplit, dedupePaybackReviews, defaultAllocations, evenShareAmounts, groupSharesByPerson, shareState, shareStatusText } from "./share-view";

const share = (overrides: Partial<SharedExpenseShare> = {}): SharedExpenseShare => ({
  id: "s1", personId: "p1", personName: "Ali", transactionId: "t1", transactionVersion: 2,
  description: "Dinner", postedOn: "2026-10-01", currencyCode: "EUR", originalMinor: "3000", openMinor: "3000", ...overrides,
});
const review = (overrides: Partial<SharedPaybackReview> = {}): SharedPaybackReview => ({
  paymentId: "pay1", paymentVersion: 1, personId: "p1", candidatePersonIds: ["p1"], suggestedShareIds: ["s1"],
  description: "Ali dinner", postedOn: "2026-10-05", currencyCode: "EUR", amountMinor: "3000", remainingMinor: "3000", status: "pending", ...overrides,
});

describe("share state", () => {
  it("distinguishes open, partly paid, paid and owed back", () => {
    expect(shareState(share())).toMatchObject({ kind: "open", paidBackMinor: 0n });
    expect(shareState(share({ openMinor: "1000" }))).toMatchObject({ kind: "partial", paidBackMinor: 2000n });
    expect(shareState(share({ openMinor: "0" }))).toMatchObject({ kind: "paid", paidBackMinor: 3000n });
    expect(shareState(share({ openMinor: "-500" }))).toMatchObject({ kind: "youOwe", paidBackMinor: 3500n });
  });
  it("names the exact amounts still owed or owed back", () => {
    expect(shareStatusText(share({ openMinor: "1000" }), "en-US")).toContain("€20.00 back");
    expect(shareStatusText(share({ openMinor: "1000" }), "en-US")).toContain("€10.00 still owed");
    expect(shareStatusText(share({ openMinor: "-500" }), "en-US")).toBe("You owe Ali €5.00 back");
    expect(shareStatusText(share({ openMinor: "0" }), "en-US")).toBe("Paid back");
  });
});

describe("even people split", () => {
  it("gives rounding cents to Me, never to a person", () => {
    expect(evenShareAmounts(9000n, 2)).toEqual({ perPersonMinor: 3000n, meMinor: 3000n });
    expect(evenShareAmounts(10000n, 2)).toEqual({ perPersonMinor: 3333n, meMinor: 3334n });
    expect(evenShareAmounts(25n, 2)).toEqual({ perPersonMinor: 8n, meMinor: 9n });
  });
  it("builds a Me remainder row plus one row per person, with new names inline", () => {
    const built = buildPeopleSplit({
      totalAbsMinor: 9000n, currency: "EUR", meCategoryId: "cat-dining", mode: "even",
      participants: [{ name: "Ali", personId: null }, { name: "Sara", personId: "p2" }],
      people: [{ id: "p2", name: "Sara" }],
    });
    expect(built.meMinor).toBe(3000n);
    expect(built.children).toEqual([
      { amount: "-30.00", categoryId: "cat-dining", note: "" },
      { amount: "-30.00", categoryId: null, note: "", personName: "Ali" },
      { amount: "-30.00", categoryId: null, note: "", personId: "p2" },
    ]);
  });
  it("puts the rounding cent in my first category and leaves each person's share unchanged", () => {
    const built = buildPeopleSplit({
      totalAbsMinor: 9001n, currency: "EUR", meCategoryId: "dining", mode: "even",
      extraCategories: [{ amount: "7.25", categoryId: "transport" }],
      participants: [{ name: "Ali", personId: null }, { name: "Sara", personId: null }], people: [],
    });
    expect(built.children.map(child => [child.amount, child.categoryId])).toEqual([
      ["-22.76", "dining"], ["-7.25", "transport"], ["-30.00", null], ["-30.00", null],
    ]);
  });
  it("keeps Me as the remainder for exact amounts and refuses a zero or negative Me share", () => {
    const built = buildPeopleSplit({
      totalAbsMinor: 9000n, currency: "EUR", meCategoryId: null, mode: "exact",
      participants: [{ name: "Ali", personId: null, amount: "25.50" }],
      people: [],
    });
    expect(built.meMinor).toBe(6450n);
    expect(() => buildPeopleSplit({
      totalAbsMinor: 9000n, currency: "EUR", meCategoryId: null, mode: "exact",
      participants: [{ name: "Ali", personId: null, amount: "90.00" }], people: [],
    })).toThrow(/zero/);
    expect(() => buildPeopleSplit({
      totalAbsMinor: 9000n, currency: "EUR", meCategoryId: null, mode: "exact",
      participants: [{ name: "Ali", personId: null, amount: "91.00" }], people: [],
    })).toThrow(/more than the total/);
  });
  it("refuses the same person twice", () => {
    expect(() => buildPeopleSplit({
      totalAbsMinor: 9000n, currency: "EUR", meCategoryId: null, mode: "even",
      participants: [{ name: "Ali", personId: null }, { name: "ali", personId: null }], people: [],
    })).toThrow(/once/);
  });
});

describe("payback proposal and grouping", () => {
  it("caps a partial payment at exactly what arrived and leaves nothing invented", () => {
    const partial = review({ amountMinor: "2000", remainingMinor: "2000" });
    expect(defaultAllocations(partial, [share()])).toEqual([{ share: share(), amountMinor: 2000n }]);
    const excess = review({ amountMinor: "5000", remainingMinor: "5000" });
    expect(defaultAllocations(excess, [share()])).toEqual([{ share: share(), amountMinor: 3000n }]);
  });
  it("spreads one payment across suggested shares oldest first as listed", () => {
    const second = share({ id: "s2", description: "Lunch", postedOn: "2026-10-03", originalMinor: "1200", openMinor: "1200" });
    const both = review({ suggestedShareIds: ["s1", "s2"], amountMinor: "4200", remainingMinor: "4200" });
    expect(defaultAllocations(both, [share(), second]).map(item => item.amountMinor)).toEqual([3000n, 1200n]);
  });
  it("keeps exactly one question per payment", () => {
    expect(dedupePaybackReviews([review(), review(), review({ paymentId: "pay2" })]).map(item => item.paymentId)).toEqual(["pay1", "pay2"]);
  });
  it("totals open amounts per person and currency without losing credit lines", () => {
    const groups = groupSharesByPerson([share(), share({ id: "s2", openMinor: "1200", originalMinor: "1200" }), share({ id: "s3", currencyCode: "USD", originalMinor: "500", openMinor: "-500" })]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.openMinor).toBe(4200n);
    expect(groups.find(group => group.currencyCode === "USD")?.openMinor).toBe(-500n);
  });
});
