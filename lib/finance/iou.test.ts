import { describe, expect, it } from "vitest";
import { iouName, iouRecord, loanPayouts, parseIouName } from "./shared-expenses";

describe("iou naming and records", () => {
  it("round-trips the person through the name", () => {
    expect(parseIouName(iouName("lent", "Mohammed Ali"))).toEqual({ direction: "lent", person: "Mohammed Ali" });
    expect(parseIouName("Savings")).toBeNull();
  });
  it("saves lent money as an asset and borrowed money as a zero-interest debt", () => {
    expect(iouRecord({ direction: "lent", person: "Mohammed", amountMinor: "50000", currencyCode: "EUR", date: "2026-10-26" })).toMatchObject({ kind: "asset", amount_minor: "50000", annual_rate_text: null });
    expect(iouRecord({ direction: "borrowed", person: "Sara", amountMinor: "20000", currencyCode: "EUR", date: "2026-10-26" })).toMatchObject({ kind: "debt", amount_minor: "-20000", annual_rate_text: "0", monthly_payment_minor: "0" });
  });
});

describe("loanPayouts", () => {
  const loan = { person: "Bilal Amin", direction: "lent" as const, amountMinor: 100000n, currencyCode: "EUR", date: "2026-09-10" };
  const row = (id: string, description: string, amount_minor: string, posted_on = "2026-09-12") => ({ id, description, amount_minor, currency_code: "EUR", posted_on });
  it("finds the transfer that lent the money, by first name, amount and date", () => {
    expect([...loanPayouts([loan], [row("a", "PayPal an Bilal", "-100000"), row("b", "Bilal", "-5000")])]).toEqual(["a"]);
  });
  it("ignores other amounts, the other direction, other people and far dates", () => {
    expect(loanPayouts([loan], [row("a", "Bilal", "100000"), row("b", "Sara", "-100000"), row("c", "Bilal", "-100000", "2026-10-30"), row("d", "Bilalx", "-100000")]).size).toBe(0);
  });
  it("treats borrowed money arriving as the payout", () => {
    expect([...loanPayouts([{ ...loan, direction: "borrowed" }], [row("a", "From Bilal Amin", "100000")])]).toEqual(["a"]);
  });
});
