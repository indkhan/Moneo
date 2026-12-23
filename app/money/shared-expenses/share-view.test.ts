import { describe, expect, it } from "vitest";
import type { SharedExpenseShare, SharedPaybackReview } from "@/lib/finance/shared-expense-types";
import { rateBook } from "@/lib/finance/fx";
import { buildPeopleSplit, dedupePaybackReviews, defaultAllocations, evenShareAmounts, owedTotals, recentCompany, shareState, summarizePeople, type PeopleParticipant } from "./share-view";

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
});

const split = (totalAbsMinor: bigint, participants: PeopleParticipant[], more: Partial<Parameters<typeof buildPeopleSplit>[0]> = {}) =>
  buildPeopleSplit({ totalAbsMinor, currency: "EUR", withMe: true, meCategoryId: "dining", participants, people: [{ id: "p2", name: "Sara" }], ...more });
const ali: PeopleParticipant = { name: "Ali", personId: null }, sara: PeopleParticipant = { name: "Sara", personId: "p2" };

describe("splitting a payment with people", () => {
  it("shares evenly and gives the rounding cent to me, never to a person", () => {
    expect(evenShareAmounts(10000n, 2)).toEqual({ perPersonMinor: 3333n, meMinor: 3334n });
    expect(split(10000n, [ali, sara]).children).toEqual([
      { amount: "-33.34", categoryId: "dining", note: "" },
      { amount: "-33.33", categoryId: null, note: "", personName: "Ali" },
      { amount: "-33.33", categoryId: null, note: "", personId: "p2" },
    ]);
  });
  it("keeps a typed amount and shares the rest evenly", () => {
    const built = split(9000n, [{ ...ali, amount: "50" }, sara]);
    expect([built.meMinor, ...built.shares.map(share => share.amountMinor)]).toEqual([2000n, 5000n, 2000n]);
  });
  it("can be paid entirely for others, to the cent", () => {
    expect(split(1001n, [ali, sara], { withMe: false }).children.map(child => child.amount)).toEqual(["-5.01", "-5.00"]);
    expect(split(9000n, [{ ...ali, amount: "90.00" }]).children).toEqual([{ amount: "-90.00", categoryId: null, note: "", personName: "Ali" }]);
  });
  it("divides my own share over categories without touching anyone else's", () => {
    expect(split(9001n, [ali, sara], { extraCategories: [{ amount: "7.25", categoryId: "transport" }] }).children.map(child => [child.amount, child.categoryId]))
      .toEqual([["-22.76", "dining"], ["-7.25", "transport"], ["-30.00", null], ["-30.00", null]]);
  });
  it("refuses shares that do not add up, and the same person twice", () => {
    expect(() => split(9000n, [{ ...ali, amount: "91.00" }])).toThrow(/more than the payment/);
    expect(() => split(9000n, [{ ...ali, amount: "80.00" }], { withMe: false })).toThrow(/10.00 EUR left/);
    expect(() => split(9000n, [ali, { name: "ali", personId: null }])).toThrow(/once/);
  });
  it("offers the people I last split with first, together and one by one", () => {
    const people = ["a", "b", "c"].map(id => ({ id, name: id.toUpperCase() }));
    const recent = recentCompany([share({ personId: "a", transactionId: "old", postedOn: "2026-09-01" }), share({ personId: "c", transactionId: "new" }), share({ personId: "b", transactionId: "new" })], people);
    expect(recent.people.map(person => person.id)).toEqual(["b", "c", "a"]);
    expect(recent.groups.map(group => group.map(person => person.id))).toEqual([["b", "c"]]);
  });
});

describe("payback proposal and grouping", () => {
  const euros = rateBook([{ id: "r", from_currency: "EUR", to_currency: "USD", rate_text: "1.25", rate_date: "2026-10-01", source: "synthetic" }], "EUR");
  it("never hands out more than arrived, or more than is open", () => {
    const amounts = (minor: string, ids = ["s1"], lines = [share()]) => defaultAllocations(review({ amountMinor: minor, remainingMinor: minor, suggestedShareIds: ids }), lines, euros).map(part => part.amountMinor);
    expect(amounts("2000")).toEqual([2000n]);
    expect(amounts("5000")).toEqual([3000n]);
    expect(amounts("4200", ["s1", "s2"], [share(), share({ id: "s2", openMinor: "1200" })])).toEqual([3000n, 1200n]);
  });
  it("keeps exactly one question per payment", () => {
    expect(dedupePaybackReviews([review(), review(), review({ paymentId: "pay2" })]).map(item => item.paymentId)).toEqual(["pay1", "pay2"]);
  });
  it("adds one person up over currencies and keeps what I owe apart", () => {
    const people = summarizePeople([share(), share({ id: "s2", currencyCode: "USD", openMinor: "1250" }), share({ id: "s3", personId: "p2", personName: "Sara", openMinor: "-500" })], euros, "2026-10-05");
    expect(people.map(person => [person.personName, person.totalMinor])).toEqual([["Ali", 4000n], ["Sara", -500n]]);
    expect(people[0]?.open).toEqual([{ currencyCode: "EUR", minor: 3000n }, { currencyCode: "USD", minor: 1250n }]);
    expect(owedTotals(people)).toEqual({ toYouMinor: 4000n, byYouMinor: 500n });
  });
});
