import { describe, expect, it } from "vitest";
import { alignPayments, samePayments, type BankPayment, type KnownPayment } from "./normalize";

const bank = (id: string, date: string, amountMinor: bigint, description = `Card ${id}`): BankPayment => ({ id, date, amountMinor, description });
const file = (postedOn: string, amountMinor: bigint, description: string, over: Partial<KnownPayment> = {}): KnownPayment => ({ postedOn, amountMinor, description, bankIds: [], storedIds: [], from: "2026-01-01", to: "2026-12-31", ...over });
const synced = (id: string, postedOn: string, amountMinor: bigint, description = `Card ${id}`) => file(postedOn, amountMinor, description, { bankIds: [id], storedIds: [id] });

describe("the same payment from two sources counts once", () => {
  it("takes the file's wording when the bank tells it differently and a day later", () => {
    expect(alignPayments([bank("a", "2026-03-03", -1999n, "AMZN Mktp DE*2X4")], [file("2026-03-02", -1999n, "Amazon Marketplace")], { from: "2026-03-01" }))
      .toEqual([{ id: "", date: "2026-03-02", description: "Amazon Marketplace" }]);
  });
  it("matches one to one: a third equal payment stays new", () => {
    const known = [file("2026-03-02", -350n, "Bakery"), file("2026-03-02", -350n, "Bakery")];
    const rows = alignPayments([bank("a", "2026-03-02", -350n), bank("b", "2026-03-02", -350n), bank("c", "2026-03-03", -350n)], known);
    expect(rows.map(row => row.description)).toEqual(["Bakery", "Bakery", "Card c"]);
    expect(rows.map(row => row.id)).toEqual(["", "", "c"]);
  });
  it("does not merge a payment the file could not have known", () => {
    const ends = { from: "2026-01-01", to: "2026-03-01" };
    expect(alignPayments([bank("a", "2026-03-03", -999n, "Streaming")], [file("2026-03-01", -999n, "Gym", ends)])[0]).toMatchObject({ id: "a" });
    expect(alignPayments([bank("a", "2026-03-03", -999n, "Gym Berlin")], [file("2026-03-01", -999n, "Gym", ends)])[0]).toMatchObject({ id: "" });
  });
  it("leaves other amounts and dates further apart alone", () => {
    expect(alignPayments([bank("a", "2026-03-06", -999n), bank("b", "2026-03-02", -998n)], [file("2026-03-02", -999n, "Gym")]).map(row => row.id)).toEqual(["a", "b"]);
  });
});

describe("bank ids", () => {
  it("leaves a payment it already has exactly as it is", () => {
    expect(alignPayments([bank("a", "2026-03-02", -100n)], [synced("a", "2026-03-02", -100n)])).toEqual([{ id: "a", date: "2026-03-02", description: "Card a" }]);
  });
  it("keeps recognising a payment the bank rewrites or moves by a day", () => {
    expect(alignPayments([bank("a", "2026-03-03", -100n, "Card a Berlin")], [synced("a", "2026-03-02", -100n)])).toEqual([{ id: "", date: "2026-03-02", description: "Card a" }]);
  });
  it("recognises a payment that was matched to the file on an earlier sync", () => {
    const matched = file("2026-03-02", -100n, "Bakery", { bankIds: ["a"] });
    expect(alignPayments([bank("a", "2026-03-03", -100n)], [matched])).toEqual([{ id: "", date: "2026-03-02", description: "Bakery" }]);
  });
  it("keeps two payments that carry the same id", () => {
    expect(alignPayments([bank("x", "2026-03-02", -100n, "One"), bank("x", "2026-03-05", -200n, "Two")], []).map(row => row.id)).toEqual(["", ""]);
    expect(alignPayments([bank("x", "2026-06-02", -100n, "One")], [synced("x", "2026-03-02", -100n)])[0]).toMatchObject({ id: "", date: "2026-06-02" });
  });
  it("counts a second equal purchase on the same day instead of asking about it", () => {
    const rows = alignPayments([bank("a", "2026-03-02", -350n, "Bakery"), bank("b", "2026-03-02", -350n, "Bakery")], [synced("a", "2026-03-02", -350n, "Bakery")]);
    expect(rows.map(row => row.id)).toEqual(["", ""]);
  });
  it("does not add everything again when a new sign-in gives payments new ids", () => {
    expect(alignPayments([bank("new-a", "2026-03-02", -100n, "Bakery")], [synced("old-a", "2026-03-02", -100n, "Bakery")])[0]).toMatchObject({ id: "" });
  });
});

describe("is this the account from the file?", () => {
  const months = Array.from({ length: 8 }, (_, index) => ({ day: `2026-03-${String(index + 1).padStart(2, "0")}`, amount: BigInt(-(index + 1) * 100) }));
  const known = months.map(({ day, amount }) => ({ postedOn: day, amountMinor: amount }));
  it("recognises the same history", () => expect(samePayments(months.map(({ day, amount }, index) => bank(`${index}`, day, amount)), known)).toBe(8));
  it("needs several different amounts, enough payments and most of both sides", () => {
    expect(samePayments(months.map(({ day }, index) => bank(`${index}`, day, -500n)), known.map(row => ({ ...row, amountMinor: -500n })))).toBe(0);
    expect(samePayments(months.slice(0, 4).map(({ day, amount }, index) => bank(`${index}`, day, amount)), known.slice(0, 4))).toBe(0);
    expect(samePayments([...months.slice(0, 5).map(({ day, amount }, index) => bank(`${index}`, day, amount)), ...Array.from({ length: 9 }, (_, index) => bank(`x${index}`, "2026-03-04", BigInt(-9000 - index)))], known)).toBe(0);
  });
});
