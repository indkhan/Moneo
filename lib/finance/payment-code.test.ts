import { expect, it } from "vitest";
import { paymentCode } from "./transaction-input";

it("writes the European payment code line by line, as banking apps read it", () => {
  expect(paymentCode({ name: "Sam Beispiel", iban: "DE89370400440532013000", amountMinor: 4230n, text: "Dinner,\nTaxi" }))
    .toBe("BCD\n002\n1\nSCT\n\nSam Beispiel\nDE89370400440532013000\nEUR42.30\n\n\nDinner, Taxi");
});

it("makes no code for nothing owed, and never lets a long text break it", () => {
  expect(paymentCode({ name: "Sam", iban: "DE89370400440532013000", amountMinor: 0n, text: "" })).toBeNull();
  expect(paymentCode({ name: "Sam", iban: "DE89370400440532013000", amountMinor: 1n, text: "x".repeat(400) })?.split("\n").at(-1)).toHaveLength(140);
});
