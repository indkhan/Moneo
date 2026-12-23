import { describe, expect, it } from "vitest";
import { rateBook } from "./fx";
import { linesPaidBack, paybackParts, settledBy, type Payback } from "./paybacks";
import type { PersonLine, PersonLoan, SharedExpenseShare } from "./shared-expense-types";

const share = (id: string, openMinor: string, postedOn: string, currencyCode = "EUR"): SharedExpenseShare => ({
  id, personId: "lena", personName: "Lena", transactionId: `t-${id}`, transactionVersion: 1, description: id, postedOn, currencyCode, originalMinor: openMinor.replace("-", ""), openMinor });
const pays = (amountMinor: bigint, currencyCode = "EUR"): Payback => ({ amountMinor, currencyCode, postedOn: "2026-12-20" });
const book = rateBook([{ id: "r", from_currency: "EUR", to_currency: "USD", rate_text: "1.1", rate_date: "2026-12-01", source: "synthetic" }], "EUR");
const ramen = share("ramen", "1200", "2026-12-01"), cinema = share("cinema", "2000", "2026-12-05"), taxi = share("taxi", "800", "2026-12-08");
const ids = (payment: Payback, lines: PersonLine[] = [ramen, cinema, taxi]) => linesPaidBack(lines, payment, book).map(line => line.id);

describe("what a payment pays back", () => {
  it("takes the one share it equals, then everything open, then the shares that add up to it", () => {
    expect(ids(pays(2000n))).toEqual(["cinema"]);
    expect(ids(pays(4000n))).toEqual(["ramen", "cinema", "taxi"]);
    expect(ids(pays(2800n))).toEqual(["cinema", "taxi"]);
  });
  it("otherwise starts with the oldest, and never gives out more than was paid", () => {
    expect(ids(pays(1500n))).toEqual(["ramen", "cinema"]);
    expect(paybackParts([ramen, cinema], pays(1500n), 1500n, book).map(part => part.amountMinor)).toEqual([1200n, 300n]);
    expect(paybackParts([ramen, cinema, taxi], pays(5000n), 5000n, book).reduce((sum, part) => sum + part.amountMinor, 0n)).toBe(4000n);
  });
  it("keeps the direction: money sent to someone only settles what the owner owes", () => {
    expect(ids(pays(-500n), [ramen, share("owed", "-500", "2026-12-02")])).toEqual(["owed"]);
  });
  it("never settles a loan stated after the payment", () => {
    const loan: PersonLoan = { id: "loan", personId: "lena", personName: "Lena", description: "Loan", postedOn: "2026-12-01", currencyCode: "EUR", originalMinor: "1000", openMinor: "1000", loanVersion: 1, valuedOn: "2026-12-21" };
    expect(ids(pays(1000n), [loan])).toEqual([]);
  });
});

describe("paid back in another currency", () => {
  const hotel = share("hotel", "11000", "2026-12-02", "USD");
  it("closes the share when the amount is about right, for exactly what arrived", () => {
    expect(paybackParts([hotel], pays(9800n), 9800n, book)).toEqual([{ share: hotel, amountMinor: 9800n, shareMinor: 11000n }]);
    expect(ids(pays(9800n), [ramen, hotel])).toEqual(["hotel"]);
  });
  it("settles the same part of the share when only part was paid", () => {
    expect(settledBy(hotel, pays(5000n), 5000n, book)).toBe(5500n);
  });
  it("offers nothing without a rate", () => {
    expect(ids(pays(9800n), [share("x", "1000", "2026-12-02", "PKR")])).toEqual([]);
  });
});
