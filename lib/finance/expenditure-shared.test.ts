import { describe, expect, it } from "vitest";
import { expenditurePosting, reportExpenditure, type ExpenditurePosting } from "./expenditure";
import { defined } from "@/lib/testing";

const options = { view: "original" as const, currencyCode: "EUR", from: "2026-10-01", to: "2026-10-31" };
const posting = (id: string, amountMinor: bigint, extra: Partial<ExpenditurePosting> = {}): ExpenditurePosting => ({
  id, amountMinor, currencyCode: "EUR", postedOn: "2026-10-05", status: "posted", kind: "ordinary", ...extra,
});

describe("shared expense parents", () => {
  it("counts only the personal share of a split purchase", () => {
    const result = reportExpenditure([
      posting("me", -3000n, { parentTransactionId: "dinner" }),
      posting("ali", -3000n, { parentTransactionId: "dinner", kind: "transfer", personId: "ali" }),
      posting("sara", -3000n, { parentTransactionId: "dinner", kind: "transfer", personId: "sara" }),
    ], [], options);
    expect(result.totals).toEqual({ incomeMinor: "0", spendingMinor: "3000", netMinor: "-3000" });
  });

  it("counts only the personal share of a proportional refund", () => {
    const result = reportExpenditure([
      posting("me", 1000n, { parentTransactionId: "refund", kind: "refund" }),
      posting("ali", 1000n, { parentTransactionId: "refund", kind: "transfer", personId: "ali" }),
    ], [], options);
    expect(result.totals).toEqual({ incomeMinor: "0", spendingMinor: "-1000", netMinor: "1000" });
  });

  it("keeps a confirmed payback out of income and a pending one incomplete", () => {
    const confirmed = reportExpenditure([
      posting("alloc", 3000n, { parentTransactionId: "pay", kind: "transfer", personId: "ali" }),
    ], [], options);
    expect(confirmed.totals).toEqual({ incomeMinor: "0", spendingMinor: "0", netMinor: "0" });
    const pending = reportExpenditure([
      posting("pay", 3000n, { reviewReasons: ["shared_payback"] }),
    ], [], options);
    expect(pending.status).toBe("incomplete");
    expect(pending.totals).toBeNull();
  });

  it("rejects person money that is not transfer-like and mixed plain person transfers", () => {
    expect(() => reportExpenditure([posting("x", -100n, { personId: "ali" })], [], options)).toThrow(/transfer-like/);
    expect(() => reportExpenditure([
      posting("me", -100n, { parentTransactionId: "dinner" }),
      posting("own", -100n, { parentTransactionId: "dinner", kind: "transfer" }),
      posting("ali", -100n, { parentTransactionId: "dinner", kind: "transfer", personId: "ali" }),
    ], [], options)).toThrow(/Inconsistent canonical parent/);
  });

  it("keeps the full dinner month at €30 spending and €0 income once both paybacks confirm", () => {
    const dinner = [
      posting("me", -3000n, { parentTransactionId: "dinner" }),
      posting("ali-share", -3000n, { parentTransactionId: "dinner", kind: "transfer", personId: "ali" }),
      posting("sara-share", -3000n, { parentTransactionId: "dinner", kind: "transfer", personId: "sara" }),
    ];
    const aliPaid = posting("ali-payback", 3000n, { parentTransactionId: "ali-pay", kind: "transfer", personId: "ali" });
    const saraPending = posting("sara-pay", 3000n, { parentTransactionId: "sara-pay", reviewReasons: ["shared_payback"] });
    const provisional = reportExpenditure([...dinner, aliPaid, saraPending], [], options);
    expect(provisional.status).toBe("incomplete");
    expect(provisional.totals).toBeNull();
    expect(provisional.availableTotals).toEqual({ incomeMinor: "0", spendingMinor: "3000", netMinor: "-3000" });
    const saraPaid = posting("sara-payback", 3000n, { parentTransactionId: "sara-pay", kind: "transfer", personId: "sara" });
    const settled = reportExpenditure([...dinner, aliPaid, saraPaid], [], options);
    expect(settled.totals).toEqual({ incomeMinor: "0", spendingMinor: "3000", netMinor: "-3000" });
  });

  it("reduces personal spending by only the owner's slice of the proportional refund", () => {
    const result = reportExpenditure([
      posting("me", -3000n, { parentTransactionId: "dinner" }),
      posting("ali-share", -3000n, { parentTransactionId: "dinner", kind: "transfer", personId: "ali" }),
      posting("sara-share", -3000n, { parentTransactionId: "dinner", kind: "transfer", personId: "sara" }),
      posting("ali-partial", 2000n, { parentTransactionId: "ali-pay", kind: "transfer", personId: "ali" }),
      posting("me-refund", 1000n, { parentTransactionId: "refund", kind: "refund" }),
      posting("ali-refund", 1000n, { parentTransactionId: "refund", kind: "transfer", personId: "ali" }),
      posting("sara-refund", 1000n, { parentTransactionId: "refund", kind: "transfer", personId: "sara" }),
    ], [], options);
    expect(result.totals).toEqual({ incomeMinor: "0", spendingMinor: "2000", netMinor: "-2000" });
  });

  it("maps the person column from an effective row", () => {
    const row = expenditurePosting({ id: "ali", parent_transaction_id: "dinner", account_id: "a", posted_on: "2026-10-05", amount_minor: "-3000", currency_code: "EUR", status: "posted", kind: "transfer", person_id: "ali" });
    expect(defined(row.personId)).toBe("ali");
  });
});
