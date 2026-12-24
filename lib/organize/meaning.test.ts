import { describe, expect, it } from "vitest";
import { readPayments, type Payment, type Reading } from "./meaning";
import type { Meaning } from "./meaning-labels";

let next = 0;
type Options = Partial<Omit<Payment, "amountMinor">> & { type?: NonNullable<Payment["facts"]>["payment_type"]; code?: string };
function pay(date: string, amount: number, payee: string | null, description: string, { type, code, ...rest }: Options = {}): Payment {
  return { id: `p${String(++next).padStart(4, "0")}`, date, amountMinor: BigInt(Math.round(amount * 100)), currency: "EUR", description, payee, payeeName: payee, payeeKind: payee ? "merchant" : null,
    category: null, categoryFrom: "source", facts: { payment_type: type ?? "transfer", bank_code: null, bank_sub_code: code ?? null, counterparty_name: payee }, ...rest };
}
const person = { payeeKind: "person" } as const;
const lastOf = (payments: Payment[], answers: [string, Meaning][] = []): Reading | undefined => {
  const incoming = payments.filter(payment => payment.amountMinor > 0n).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  return readPayments(payments, new Map(answers)).find(reading => reading.id === incoming?.id);
};
const monthly = (amount: number, payee: string, text: string, months: number, options?: Options) => Array.from({ length: months }, (_, index) => pay(`2026-${String(index + 1).padStart(2, "0")}-27`, amount, payee, text, options));

describe("earned", () => {
  it.each([
    ["salary in German", [pay("2026-03-27", 3180, "Muster Werke GmbH", "Gehalt März")]],
    ["salary in English", [pay("2026-03-27", 3180, "Sample Works Ltd", "Salary March")]],
    ["salary known by its bank code only", [pay("2026-03-27", 3180, "Muster Werke GmbH", "2026-03", { code: "RCDT-SALA" })]],
    ["wages from a private employer", [pay("2026-03-27", 520, "Carla Muster", "Lohn Minijob", person)]],
    ["pension", [pay("2026-03-31", 1400, "Deutsche Rentenversicherung", "Rentenzahlung")]],
    ["child benefit", [pay("2026-03-05", 250, "Familienkasse", "Kindergeld KG123")]],
    ["student grant", [pay("2026-03-30", 800, "Amt für Ausbildung", "BAföG 03/26")]],
    ["interest named by the bank", [pay("2026-03-31", 2.14, null, "Zinsen 1. Quartal")]],
    ["interest known by its type only", [pay("2026-03-31", 2.14, null, "Abschluss", { type: "fee_interest" })]],
    ["a dividend", [pay("2026-05-12", 31.2, "Depotbank", "Dividende Musterfonds")]],
    ["interest from a bank that also charges fees", [pay("2026-03-01", -4.9, "Beispielbank", "Kontoführung"), pay("2026-03-31", 3, "Beispielbank", "Interest earned")]],
    ["a company that pays every month and was never paid", monthly(450, "Verlag Beispiel", "RE 2026", 4)],
    ["salary from an employer whose canteen was paid", [...monthly(-20, "Muster Werke GmbH", "Kantine", 3), pay("2026-04-27", 3180, "Muster Werke GmbH", "Lohn/Gehalt")]],
    ["what the owner filed under Income", [pay("2026-03-05", 90, "Nachbar", "Danke", { category: "Income", categoryFrom: "owner" })]],
    ["what a file calls Salary", [pay("2026-03-05", 90, "Firma", "Zahlung", { category: "Salary" })]],
  ])("%s", (_name, payments) => expect(lastOf(payments)?.meaning).toBe("earned"));
});

describe("came back", () => {
  const order = pay("2026-03-05", -39.99, "Amazon", "AMZN Mktp 302-11");
  it("an order that came back in full cancels that order", () =>
    expect(lastOf([order, pay("2026-03-20", 39.99, "Amazon", "AMZN Mktp 302-11")])).toMatchObject({ meaning: "back", refundOf: order.id }));
  it("a month later, and in the next year", () => {
    const bought = pay("2025-12-12", -39.99, "Amazon", "AMZN Mktp");
    expect(lastOf([bought, pay("2026-01-14", 39.99, "Amazon", "AMZN Mktp")])).toMatchObject({ meaning: "back", refundOf: bought.id });
  });
  it("the shop is only named in the text and the bank puts the owner as sender", () => {
    const bought = pay("2026-03-05", -59, "shop.example", "Card payment shop.example");
    expect(lastOf([bought, pay("2026-03-15", 59, "Robin Beispiel", "Refund from shop.example", person)])).toMatchObject({ meaning: "back", refundOf: bought.id });
  });
  it("part of an order lowers spending, linked when only one order fits", () => {
    expect(lastOf([order, pay("2026-03-20", 12.5, "Amazon", "Teilerstattung")])).toMatchObject({ meaning: "back", refundOf: order.id });
    const other = pay("2026-03-07", -80, "Amazon", "AMZN Mktp");
    expect(lastOf([order, other, pay("2026-03-20", 12.5, "Amazon", "Refund")])).toEqual({ id: expect.any(String), meaning: "back" });
  });
  it("two equal orders long ago: no guess which one", () =>
    expect(lastOf([pay("2026-01-05", -20, "Amazon", "A"), pay("2026-01-06", -20, "Amazon", "B"), pay("2026-05-20", 20, "Amazon", "Refund")])).toEqual({ id: expect.any(String), meaning: "back" }));
  it("two equal orders and two returns take one order each", () => {
    const first = pay("2026-03-05", -20, "Amazon", "A"), second = pay("2026-03-06", -20, "Amazon", "B");
    const read = readPayments([first, second, pay("2026-03-15", 20, "Amazon", "R1"), pay("2026-03-16", 20, "Amazon", "R2")], new Map());
    expect(new Set(read.map(reading => reading.refundOf))).toEqual(new Set([first.id, second.id]));
  });
  it("an order already refunded is not refunded again", () =>
    expect(lastOf([{ ...order, refundedMinor: 3999n }, pay("2026-03-22", 39.99, "Amazon", "Refund")])).toEqual({ id: expect.any(String), meaning: "back" }));
  it("never links across currencies", () =>
    expect(lastOf([order, { ...pay("2026-03-20", 39.99, "Amazon", "Refund"), currency: "USD" }])).toEqual({ id: expect.any(String), meaning: "back" }));
  it("a purchase after the money cannot be its order", () =>
    expect(lastOf([pay("2026-04-05", -39.99, "Amazon", "Later"), pay("2026-03-20", 39.99, "Amazon", "Refund")])).toEqual({ id: expect.any(String), meaning: "back" }));
  it("a bounced payment cancels the payment, whoever the bank names", () => {
    const sent = pay("2026-03-10", -64, "Stadtwerke", "Strom Abschlag");
    expect(lastOf([sent, pay("2026-03-12", 64, "Beispielbank", "Rücklastschrift Strom")])).toMatchObject({ meaning: "back", refundOf: sent.id });
    expect(lastOf([sent, pay("2026-03-12", 64, null, "Payment return")])).toMatchObject({ meaning: "back", refundOf: sent.id });
    expect(lastOf([sent, pay("2026-05-12", 64, null, "Payment return")])).toEqual({ id: expect.any(String), meaning: "back" });
  });
  it.each([
    ["energy credit at the end of the year", [...monthly(-64, "Stadtwerke", "Abschlag", 6), pay("2026-07-10", 120, "Stadtwerke", "Guthaben Jahresabrechnung")]],
    ["energy credit larger than what was paid here", [pay("2026-06-01", -64, "Stadtwerke", "Abschlag"), pay("2026-07-10", 120, "Stadtwerke", "Guthaben")]],
    ["income tax back", [pay("2026-06-10", 640, "Finanzamt", "Einkommensteuererstattung 2025")]],
    ["wage tax back is not a wage", [pay("2026-06-10", 640, "Finanzamt", "Lohnsteuererstattung")]],
    ["rental deposit from a private landlord", [...monthly(-700, "Karl Vermieter", "Miete", 3, person), pay("2026-08-10", 1400, "Karl Vermieter", "Kaution", person)]],
    ["travel expenses from the employer", [pay("2026-03-12", 212.4, "Muster Werke GmbH", "Reisekosten Auslagen März")]],
    ["insurance reimburses a doctor", [pay("2026-03-12", 80, "Krankenkasse", "Kostenerstattung")]],
    ["cashback", [pay("2026-03-12", 1.2, "Kartenbank", "Cashback")]],
    ["a shop without any word for it", [pay("2026-03-05", -100, "Möbelhaus", "Einkauf"), pay("2026-03-15", 40, "Möbelhaus", "2231")]],
    ["a friend repays what was lent", [pay("2026-03-05", -50, "Anna Berg", "bis Freitag", person), pay("2026-03-09", 50, "Anna Berg", "danke", person)]],
    ["the owner filed it under Shopping", [pay("2026-03-15", 40, "Someone", "2231", { category: "Shopping", categoryFrom: "owner" })]],
  ])("%s", (_name, payments) => expect(lastOf(payments)?.meaning).toBe("back"));
});

describe("neither or not known yet", () => {
  it.each([
    ["cash put into the bank", [pay("2026-03-05", 200, null, "Einzahlung", { type: "cash" })], "neither"],
    ["a move inside the bank", [pay("2026-03-05", 200, "Tagesgeld", "Umbuchung", { payeeKind: "internal" })], "neither"],
    ["the owner's own account elsewhere", [pay("2026-03-05", 200, "Robin Beispiel", "Haushalt", { payeeKind: "own_account" })], "neither"],
    ["a friend who was never paid", [pay("2026-03-05", 25, "Anna Berg", "Pizza", person)], "unsure"],
    ["a friend who sends more than was ever sent", [pay("2026-03-01", -10, "Anna Berg", "x", person), pay("2026-03-05", 25, "Anna Berg", "Pizza", person)], "unsure"],
    ["a person AI filed under Income", [pay("2026-03-05", 65, "Carla Muster", "bestell den Beamer nicht", { category: "Income", categoryFrom: "ai" })], "unsure"],
    ["a company seen for the first time", [pay("2026-03-05", 300, "Firma Neu", "RE 77")], "unsure"],
    ["marketplace payout after buying there", [pay("2026-03-01", -80, "eBay", "Order"), pay("2026-03-05", 60, "eBay", "Payout")], "unsure"],
    ["money every month from a person", monthly(300, "Eltern Muster", "für dich", 4, person), "unsure"],
  ] as const)("%s", (_name, payments, meaning) => expect(lastOf([...payments])?.meaning).toBe(meaning));
});

describe("the owner's answer", () => {
  const anna = (text: string) => [pay("2026-03-05", 25, "Anna Berg", text, person)];
  it.each(["earned", "back", "neither"] as const)("every payment from Anna is %s", meaning => expect(lastOf(anna("Pizza"), [["Anna Berg", meaning]])?.meaning).toBe(meaning));
  it("does not turn a salary from the same company into expenses", () =>
    expect(lastOf([pay("2026-03-27", 3180, "Muster Werke GmbH", "Gehalt")], [["Muster Werke GmbH", "back"]])?.meaning).toBe("earned"));
  it("does not turn expenses from the same company into salary", () =>
    expect(lastOf([pay("2026-03-27", 80, "Muster Werke GmbH", "Spesen")], [["Muster Werke GmbH", "earned"]])?.meaning).toBe("back"));
});

it("says nothing about money that left", () => expect(readPayments([pay("2026-03-05", -39.99, "Amazon", "Order")], new Map())).toEqual([]));
