import { describe, expect, it, vi } from "vitest";
import type { Db, ReadonlyDb } from "@/lib/database";
import { createSharedExpensePerson, decideSharedPayback, listSharedExpenseShares, listSharedPaybackAllocations, listSharedPaybackReviews, loadSharedPeopleMovements, queueSharedPaybackReviews, sharedPeopleMovementsFromRows, sharedPeopleTotals, undoSharedPayback, type SharedEffectivePersonRow } from "./shared-expenses";

const workspace = "00000000-0000-4000-8000-000000000001";
const ali = "00000000-0000-4000-8000-000000000002";
const share = "00000000-0000-4000-8000-000000000003";
const payment = "00000000-0000-4000-8000-000000000004";
const purchase = "00000000-0000-4000-8000-000000000005";
const request = "00000000-0000-4000-8000-000000000006";
const allocation = "00000000-0000-4000-8000-000000000007";

type Query = PromiseLike<{ data: unknown[]; error: null }> & {
  select: () => Query; eq: () => Query; in: () => Query; order: () => Query; limit: () => Query;
};

function query(data: unknown[]): Query {
  const result = Promise.resolve({ data, error: null }) as unknown as Query;
  result.select = () => result;
  result.eq = () => result;
  result.in = () => result;
  result.order = () => result;
  result.limit = () => result;
  return result;
}

describe("shared expense adapter", () => {
  it("maps shares, reviews and allocations to the shared types", async () => {
    const tables: Record<string, unknown[]> = {
      shared_expense_shares: [{ id: share, person_id: ali, person_name: "Ali", transaction_id: purchase, transaction_version: 1, description: "Dinner", posted_on: "2026-10-01", currency_code: "EUR", original_minor: "3000", open_minor: "-1000" }],
      shared_payback_review_rows: [{ payment_id: payment, payment_version: 2, person_id: ali, candidate_person_ids: [ali], suggested_share_ids: [share], description: "Ali pays", posted_on: "2026-10-03", currency_code: "EUR", amount_minor: "3000", remaining_minor: "0", status: "pending" }],
      shared_payback_allocation_rows: [{ id: allocation, payment_id: payment, payment_version: 1, share_id: share, amount_minor: "-1000", currency_code: "EUR", share_minor: "-1000", share_currency: "EUR", description: "Return", posted_on: "2026-10-14" }],
    };
    const db = { from: (table: string) => query(tables[table] ?? []) } as unknown as ReadonlyDb;
    await expect(listSharedExpenseShares(db, workspace, { personId: ali })).resolves.toEqual([
      { id: share, personId: ali, personName: "Ali", transactionId: purchase, transactionVersion: 1, description: "Dinner", postedOn: "2026-10-01", currencyCode: "EUR", originalMinor: "3000", openMinor: "-1000" },
    ]);
    await expect(listSharedPaybackReviews(db, workspace, { openOnly: true })).resolves.toMatchObject([{ paymentId: payment, status: "pending", remainingMinor: "0" }]);
    await expect(listSharedPaybackAllocations(db, workspace, { shareIds: [share] })).resolves.toMatchObject([{ id: allocation, amountMinor: "-1000" }]);
  });

  it("creates a person and sends confirm, unrelated, undo and queued reviews to their RPCs", async () => {
    const rpc = vi.fn(async () => ({ data: { id: ali, name: "Ali" }, error: null }));
    const db = { rpc } as unknown as Db;
    await expect(createSharedExpensePerson(db, " Ali ")).resolves.toEqual({ id: ali, name: "Ali" });
    expect(rpc).toHaveBeenCalledWith("create_expense_person", { p_name: "Ali" });
    rpc.mockClear();
    await decideSharedPayback(db, { paymentId: payment, paymentVersion: 0, requestId: request, kind: "confirm", shares: [{ shareId: share, transactionVersion: 1, amountMinor: "3000" }], rememberSenderAs: ali });
    expect(rpc).toHaveBeenCalledWith("decide_shared_payback", {
      p_payment_id: payment, p_expected_version: 0, p_request_id: request,
      p_decision: { kind: "confirm", shares: [{ shareId: share, transactionVersion: 1, amountMinor: "3000" }], rememberSenderAs: ali },
    });
    rpc.mockClear();
    await decideSharedPayback(db, { paymentId: payment, paymentVersion: 0, requestId: request, kind: "unrelated" });
    expect(rpc).toHaveBeenCalledWith("decide_shared_payback", expect.objectContaining({ p_decision: { kind: "unrelated" } }));
    rpc.mockClear();
    await undoSharedPayback(db, allocation, 1, request);
    expect(rpc).toHaveBeenCalledWith("undo_shared_payback", { p_allocation_id: allocation, p_expected_version: 1, p_request_id: request });
    rpc.mockClear();
    await queueSharedPaybackReviews(db, workspace, [{ paymentId: payment, paymentVersion: 0, personId: ali, candidatePersonIds: [ali, ali], suggestedShareIds: [share] }]);
    expect(rpc).toHaveBeenCalledWith("queue_shared_payback_reviews", {
      p_workspace: workspace,
      p_suggestions: [{ paymentId: payment, paymentVersion: 0, personId: ali, candidatePersonIds: [ali], suggestedShareIds: [share] }],
    });
    rpc.mockClear();
    await queueSharedPaybackReviews(db, workspace, []);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("derives dated people movements for the dinner, a proportional refund and a return", () => {
    const dinner = "00000000-0000-4000-8000-000000000010";
    const sara = "00000000-0000-4000-8000-000000000011";
    const aliShare = "00000000-0000-4000-8000-000000000012";
    const saraShare = "00000000-0000-4000-8000-000000000013";
    const row = (id: string, parent: string, person: string | null, amount: string, posted: string, refundOf: string | null = null): SharedEffectivePersonRow =>
      ({ id, parent_transaction_id: parent, person_id: person, amount_minor: amount, currency_code: "EUR", posted_on: posted, refund_of_id: refundOf });
    const purchaseRows = [
      row(aliShare, dinner, ali, "-3000", "2026-10-01"),
      row(saraShare, dinner, sara, "-3000", "2026-10-01"),
    ];
    const aliPayback = row("00000000-0000-4000-8000-000000000014", "00000000-0000-4000-8000-000000000015", ali, "3000", "2026-10-03");
    const refundRows = [
      row("00000000-0000-4000-8000-000000000016", "00000000-0000-4000-8000-000000000017", ali, "1000", "2026-10-13", dinner),
      row("00000000-0000-4000-8000-000000000018", "00000000-0000-4000-8000-000000000017", sara, "1000", "2026-10-13", dinner),
    ];
    const returnRow = row("00000000-0000-4000-8000-000000000019", "00000000-0000-4000-8000-000000000020", ali, "-1000", "2026-10-14");
    const allocations = [
      { id: aliPayback.id, shareId: aliShare, settledMinor: "3000", settledCurrency: "EUR" },
      { id: returnRow.id, shareId: aliShare, settledMinor: "-1000", settledCurrency: "EUR" },
    ];
    const movements = sharedPeopleMovementsFromRows([...purchaseRows, aliPayback, ...refundRows, returnRow], allocations);
    expect(movements.map(movement => [movement.source, movement.personId === ali ? "ali" : "sara", movement.deltaMinor, movement.postedOn])).toEqual([
      ["purchase", "ali", "3000", "2026-10-01"],
      ["purchase", "sara", "3000", "2026-10-01"],
      ["payback", "ali", "-3000", "2026-10-03"],
      ["refund", "ali", "-1000", "2026-10-13"],
      ["refund", "sara", "-1000", "2026-10-13"],
      ["payback", "ali", "1000", "2026-10-14"],
    ]);
    const totalsOn = (date: string) => Object.fromEntries(sharedPeopleTotals(movements, date).map(total => [total.personId === ali ? "ali" : "sara", total.netMinor]));
    expect(totalsOn("2026-10-02")).toEqual({ ali: "3000", sara: "3000" });
    expect(totalsOn("2026-10-12")).toEqual({ sara: "3000" });
    expect(totalsOn("2026-10-13")).toEqual({ ali: "-1000", sara: "2000" });
    expect(totalsOn("2026-10-14")).toEqual({ sara: "2000" });
    const undone = sharedPeopleMovementsFromRows(purchaseRows, []);
    expect(sharedPeopleTotals(undone, "2026-10-03")).toEqual([
      { personId: ali, currencyCode: "EUR", netMinor: "3000" },
      { personId: sara, currencyCode: "EUR", netMinor: "3000" },
    ]);
  });

  it("settles a share in the share's currency when the payback came in another one", () => {
    const row = (id: string, amount: string, currency_code: string, posted_on: string): SharedEffectivePersonRow => ({ id, parent_transaction_id: id, person_id: ali, amount_minor: amount, currency_code, posted_on, refund_of_id: null });
    const movements = sharedPeopleMovementsFromRows([row(share, "-11000", "USD", "2026-10-01"), row(allocation, "9800", "EUR", "2026-10-05")],
      [{ id: allocation, shareId: share, settledMinor: "11000", settledCurrency: "USD" }]);
    expect(sharedPeopleTotals(movements, "2026-10-04")).toEqual([{ personId: ali, currencyCode: "USD", netMinor: "11000" }]);
    expect(sharedPeopleTotals(movements, "2026-10-05")).toEqual([]);
  });

  it("loads only posted person rows and allocation ids from the effective projection", async () => {
    const tables: Record<string, unknown[]> = {
      effective_transactions: [
        { id: share, parent_transaction_id: purchase, person_id: ali, amount_minor: "-3000", currency_code: "EUR", posted_on: "2026-10-01", refund_of_id: null, status: "posted", kind: "transfer" },
        { id: "mine", parent_transaction_id: purchase, person_id: null, amount_minor: "-3000", currency_code: "EUR", posted_on: "2026-10-01", refund_of_id: null, status: "posted", kind: "ordinary" },
      ],
      shared_payback_allocation_rows: [{ id: allocation, share_id: share, share_minor: "3000", share_currency: "EUR" }],
    };
    const ranged = (table: string) => {
      const data = tables[table] ?? [];
      const query: Record<string, unknown> = {
        select: () => query, eq: () => query, not: () => query, order: () => query,
        range: async (start: number, end: number) => ({ data: data.slice(start, end + 1), error: null, count: data.length }),
      };
      return query;
    };
    const db = { from: ranged } as unknown as ReadonlyDb;
    await expect(loadSharedPeopleMovements(db, workspace)).resolves.toEqual([
      { personId: ali, currencyCode: "EUR", postedOn: "2026-10-01", deltaMinor: "3000", source: "purchase", sourceTransactionId: purchase, shareId: share },
    ]);
  });

  it("refuses duplicate shares and non-positive amounts before any RPC", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    const db = { rpc } as unknown as Db;
    await expect(decideSharedPayback(db, {
      paymentId: payment, paymentVersion: 0, requestId: request, kind: "confirm",
      shares: [
        { shareId: share, transactionVersion: 1, amountMinor: "1" },
        { shareId: share, transactionVersion: 1, amountMinor: "1" },
      ],
    })).rejects.toThrow(/each share once/);
    await expect(decideSharedPayback(db, {
      paymentId: payment, paymentVersion: 0, requestId: request, kind: "confirm",
      shares: [{ shareId: share, transactionVersion: 1, amountMinor: "0" }],
    })).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
});
