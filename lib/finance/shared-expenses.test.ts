import { describe, expect, it, vi } from "vitest";
import type { Db, ReadonlyDb } from "@/lib/database";
import { createSharedExpensePerson, decideSharedPayback, listSharedExpenseShares, listSharedPaybackAllocations, listSharedPaybackReviews, queueSharedPaybackReviews, undoSharedPayback } from "./shared-expenses";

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
      shared_payback_allocation_rows: [{ id: allocation, payment_id: payment, payment_version: 1, share_id: share, amount_minor: "-1000", currency_code: "EUR", description: "Return", posted_on: "2026-10-14" }],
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
