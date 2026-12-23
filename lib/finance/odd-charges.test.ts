import { expect, it } from "vitest";
import type { LedgerRow } from "./ledger-rows";
import { limitIdeas } from "./limit-ideas";
import { oddCharges } from "./odd-charges";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n: number, date: string, description: string, amountMinor: bigint, categoryId: string | null = null): LedgerRow =>
  ({ id: id(n), date, description, amountMinor, currency: "EUR", accountId: id(900), categoryId, payee: null, kind: "ordinary", status: "posted", reviewReasons: [] });

it("finds same-day duplicates, fees and outsized charges", () => {
  const usual = Array.from({ length: 12 }, (_, n) => row(n + 1, `2026-08-${String(n + 1).padStart(2, "0")}`, `SHOP ${n}`, -2000n));
  const findings = oddCharges([...usual, row(20, "2026-10-01", "CAFE LUNA 4411", -450n), row(21, "2026-10-01", "CAFE LUNA 9912", -450n), row(22, "2026-10-05", "Monthly account fee", -500n), row(23, "2026-10-06", "LAPTOP STORE", -150000n)], "2026-10-16");
  expect(findings.map(item => item.conflictKey)).toEqual(expect.arrayContaining([`duplicate:${id(20)}:${id(21)}`, "fees:EUR", `large:${id(23)}`]));
  expect(findings.find(item => item.conflictKey === "fees:EUR")?.evidence.facts[0]?.value).toBe("€5.00");
});

it("does not call the rent unusual when the same payee was paid about as much before", () => {
  const usual = Array.from({ length: 12 }, (_, n) => row(n + 1, `2026-08-${String(n + 1).padStart(2, "0")}`, `SHOP ${n}`, -2000n)), rent = id(70);
  const large = (before: bigint) => oddCharges([...usual, { ...row(30, "2026-09-01", "Rent MREF 1", before), payee: rent }, { ...row(31, "2026-10-01", "Rent October", -89000n), payee: rent }], "2026-10-16").map(item => item.conflictKey);
  expect(large(-85000n)).not.toContain(`large:${id(31)}`);
  expect(large(-9000n)).toContain(`large:${id(31)}`);
});

it("suggests a rounded usual amount from three complete months and skips categories that have a limit", () => {
  const dining = id(60), rows = [row(1, "2026-07-10", "A", -21000n, dining), row(2, "2026-08-10", "B", -18050n, dining), row(3, "2026-09-10", "C", -25000n, dining), row(4, "2026-10-10", "this month", -99999n, dining)];
  expect(limitIdeas(rows, new Map([[dining, "Dining"]]), [], "2026-10-16")[0]?.payload).toEqual({ categoryId: dining, currencyCode: "EUR", limitMinor: "21000" });
  expect(limitIdeas(rows, new Map(), [{ categoryId: dining, currencyCode: "EUR" }], "2026-10-16")).toEqual([]);
});
