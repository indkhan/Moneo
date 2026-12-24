import { describe, expect, it } from "vitest";
import { convertFx, impliedRate, minorDigits, OFFICIAL_RATE_SOURCE, rateBook } from "./fx";

describe("minorDigits", () => {
  it("returns correct minor digits for known currencies", () => {
    expect(minorDigits("EUR")).toBe(2);
    expect(minorDigits("USD")).toBe(2);
    expect(minorDigits("GBP")).toBe(2);
    expect(minorDigits("JPY")).toBe(0);
    expect(minorDigits("KRW")).toBe(0);
    expect(minorDigits("KWD")).toBe(3);
  });

  it("normalizes case and whitespace", () => {
    expect(minorDigits("eur")).toBe(2);
    expect(minorDigits("  USD  ")).toBe(2);
    expect(minorDigits("jpy")).toBe(0);
  });

  it("uses accounting precision rather than locale display rounding", () => {
    for (const currency of ["AFN", "COP", "HUF", "IDR", "MGA"]) expect(minorDigits(currency)).toBe(2);
    expect(minorDigits("IQD")).toBe(3);
    expect(minorDigits("CLF")).toBe(4);
  });

  it("throws for invalid currency codes", () => {
    expect(() => minorDigits("")).toThrow("Invalid currency code");
    expect(() => minorDigits("EU")).toThrow("Invalid currency code");
    expect(() => minorDigits("EURO")).toThrow("Invalid currency code");
    expect(() => minorDigits("123")).toThrow("Invalid currency code");
    expect(() => minorDigits("XXX")).toThrow("Invalid currency code");
  });
});

describe("exact FX conversion", () => {
  it("converts minor units exactly, beyond float precision, preserving source and rate", () => {
    const result = convertFx({ amountMinor: 9007199254740993n, from: "EUR", to: "USD", rate: "1", source: "ecb", date: "2026-09-25" });
    expect(result.status).toBe("available");
    if (result.status !== "available") throw new Error("expected available");
    expect(result.amountMinor).toBe(9007199254740993n);
    expect(result.currencyCode).toBe("EUR");
    expect(result.converted).toEqual({ amountMinor: 9007199254740993n, currencyCode: "USD" });
    expect(result.rate).toEqual({ numerator: 1n, denominator: 1n });
    expect(result.source).toBe("ecb");
    expect(result.date).toBe("2026-09-25");
  });

  it("applies exact decimal-string rates across different minor digits", () => {
    const eurUsd = convertFx({ amountMinor: 100n, from: "EUR", to: "USD", rate: "1.08", source: "ecb", date: "2026-09-25" });
    if (eurUsd.status !== "available") throw new Error("expected available");
    expect(eurUsd.converted.amountMinor).toBe(108n);
    const jpyEur = convertFx({ amountMinor: 100n, from: "JPY", to: "EUR", rate: "0.0062", source: "ecb", date: "2026-09-25" });
    if (jpyEur.status !== "available") throw new Error("expected available");
    expect(jpyEur.converted.amountMinor).toBe(62n);
    const ratio = convertFx({ amountMinor: 100n, from: "USD", to: "EUR", rate: { numerator: 88n, denominator: 100n }, source: "ecb", date: "2026-09-25" });
    if (ratio.status !== "available") throw new Error("expected available");
    expect(ratio.converted.amountMinor).toBe(88n);
  });

  it("rounds derived minor units half-up, away from zero", () => {
    const cases: Array<[bigint, bigint]> = [
      [1n, 1n],
      [3n, 2n],
      [2n, 1n],
      [0n, 0n],
      [-1n, -1n],
      [-3n, -2n],
    ];
    for (const [amountMinor, expectedMinor] of cases) {
      const result = convertFx({ amountMinor, from: "EUR", to: "JPY", rate: "50", source: "ecb", date: "2026-09-25" });
      if (result.status !== "available") throw new Error("expected available");
      expect(result.converted).toEqual({ amountMinor: expectedMinor, currencyCode: "JPY" });
    }
  });

  it("needs no rate for same-currency amounts", () => {
    const result = convertFx({ amountMinor: 123n, from: "GBP", to: "GBP", rate: undefined, source: "ecb", date: "2026-09-25" });
    expect(result.status).toBe("available");
    if (result.status !== "available") throw new Error("expected available");
    expect(result.converted).toEqual({ amountMinor: 123n, currencyCode: "GBP" });
  });

  it("returns unavailable, keeping the original, when currency or rate metadata is missing", () => {
    expect(convertFx({ amountMinor: 100n, from: "CHF", to: "EUR", rate: undefined, source: "ecb", date: "2026-09-25" }))
      .toEqual({ status: "unavailable", missingInputs: ["rate:CHF->EUR"], amountMinor: 100n, currencyCode: "CHF" });
    expect(convertFx({ amountMinor: 100n, from: "EUR", to: "USD", rate: undefined, source: "ecb", date: "2026-09-25" }))
      .toEqual({ status: "unavailable", missingInputs: ["rate:EUR->USD"], amountMinor: 100n, currencyCode: "EUR" });
  });

  it("rejects inexact or invalid rate and date inputs", () => {
    const base = { amountMinor: 100n, from: "EUR", to: "USD", source: "ecb", date: "2026-09-25" };
    expect(() => convertFx({ ...base, rate: "1.08.1" })).toThrow("Invalid rate");
    expect(() => convertFx({ ...base, rate: { numerator: 1n, denominator: 0n } })).toThrow("Invalid rate");
    expect(() => convertFx({ ...base, rate: "0" })).toThrow("Invalid rate");
    expect(() => convertFx({ ...base, rate: "1", date: "2026-13-01" })).toThrow("Invalid date");
  });

  it("converts KRW (0 digits) and KWD (3 digits) correctly", () => {
    const krwToUsd = convertFx({ amountMinor: 1000n, from: "KRW", to: "USD", rate: "0.00075", source: "ecb", date: "2026-09-25" });
    if (krwToUsd.status !== "available") throw new Error("expected available");
    expect(krwToUsd.converted.amountMinor).toBe(75n);

    const kwdToUsd = convertFx({ amountMinor: 1000n, from: "KWD", to: "USD", rate: "3.25", source: "ecb", date: "2026-09-25" });
    if (kwdToUsd.status !== "available") throw new Error("expected available");
    expect(kwdToUsd.converted.amountMinor).toBe(325n);

    const usdToKrw = convertFx({ amountMinor: 100n, from: "USD", to: "KRW", rate: "1333", source: "ecb", date: "2026-09-25" });
    if (usdToKrw.status !== "available") throw new Error("expected available");
    expect(usdToKrw.converted.amountMinor).toBe(1333n);
  });

  it("returns unavailable for unknown currency codes without throwing", () => {
    const result = convertFx({ amountMinor: 100n, from: "XXX", to: "USD", rate: "1", source: "ecb", date: "2026-09-25" });
    expect(result.status).toBe("unavailable");
    if (result.status !== "unavailable") throw new Error("expected unavailable");
    expect(result.missingInputs[0]).toBe("currency:XXX");
  });
});

describe("rate book", () => {
  const rate = (from_currency: string, to_currency: string, rate_text: string, rate_date: string, source = OFFICIAL_RATE_SOURCE) => ({ id: `${from_currency}${to_currency}${rate_date}`, from_currency, to_currency, rate_text, rate_date, source });

  it("uses the rate in force on the day: weekends take Friday's, never a later one", () => {
    const book = rateBook([rate("USD", "EUR", "0.5", "2026-12-18"), rate("USD", "EUR", "0.9", "2026-12-21")], "EUR");
    expect(book.convert(100_00n, "USD", "2026-12-20")).toBe(50_00n);
    expect(book.convert(100_00n, "USD", "2026-12-21")).toBe(90_00n);
    expect(book.quote("USD", "2026-12-20")).toMatchObject({ date: "2026-12-18", ids: ["USDEUR2026-12-18"] });
  });

  it("falls back to the first known rate for days before it, and says which day that is", () => {
    const book = rateBook([rate("PKR", "EUR", "0.003", "2026-12-20", "manual"), rate("PKR", "EUR", "0.004", "2026-12-22", "manual")], "EUR");
    expect(book.convert(1000_00n, "PKR", "2026-01-05")).toBe(3_00n);
    expect(book.quote("PKR", "2026-01-05")?.date).toBe("2026-12-20");
  });

  it("reads pairs backwards and through the euro", () => {
    const rates = [rate("EUR", "USD", "1.25", "2026-12-21"), rate("EUR", "INR", "100", "2026-12-18")];
    expect(rateBook(rates, "EUR").convert(125_00n, "USD", "2026-12-21")).toBe(100_00n);
    expect(rateBook(rates, "INR").convert(1_25n, "USD", "2026-12-21")).toBe(100_00n);
    expect(rateBook(rates, "INR").quote("USD", "2026-12-21")?.date).toBe("2026-12-18");
    expect(rateBook(rates, "USD").convert(100_00n, "INR", "2026-12-21")).toBe(1_25n);
  });

  it("lets the owner's own rate win on its day only", () => {
    const book = rateBook([rate("EUR", "USD", "2", "2026-12-21"), rate("USD", "EUR", "0.8", "2026-12-21", "card statement"), rate("EUR", "USD", "4", "2026-12-22")], "EUR");
    expect(book.convert(100_00n, "USD", "2026-12-21")).toBe(80_00n);
    expect(book.convert(100_00n, "USD", "2026-12-22")).toBe(25_00n);
  });

  it("adds up several currencies and names what it could not convert instead of counting it as zero", () => {
    const missing = new Set<string>();
    expect(rateBook([rate("EUR", "USD", "2", "2026-12-21")], "EUR").total([["EUR", 1_00n], ["USD", 4_00n], ["PKR", 5_00n], ["GBP", 0n]], "2026-12-21", missing)).toBe(3_00n);
    expect([...missing]).toEqual(["PKR"]);
  });
});

it("reads the rate out of the two sides of a transfer, also between currencies with different decimals", () => {
  expect(impliedRate(10000n, "EUR", 11800n, "USD")).toBe("1.1800");
  expect(impliedRate(1600000n, "JPY", 1000000n, "EUR")).toBe("0.0063");
});
