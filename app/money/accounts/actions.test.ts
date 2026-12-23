import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { updateBalance } from "./actions";

const fixture = vi.hoisted(() => ({ rpc: vi.fn(), currency: "EUR", timezone: "Europe/Berlin" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { currency_code: fixture.currency }, error: null }) };
  return { workspace: { id: "workspace", timezone: fixture.timezone }, supabase: { rpc: fixture.rpc, from: () => query } };
} }));

const id = "00000000-0000-4000-8000-000000000001";
const payment = { id, version: 0, amount_minor: "-100", currency_code: "EUR", posted_on: "2026-10-01", posted_at: null };
const save = (changes: Record<string, string> = {}) => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ accountId: id, amount: "1000.00", asOf: "2026-10-01", expectedSnapshotId: "", expectedVersion: "0", requestId: id, ...changes })) form.set(key, value);
  return updateBalance({}, form);
};
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-09-30T22:30:00Z"));
  fixture.rpc.mockReset().mockResolvedValue({ error: null }); fixture.currency = "EUR"; fixture.timezone = "Europe/Berlin";
});
afterEach(() => vi.useRealTimers());

it("records today's balance by the owner's calendar, not UTC's, and never invents reviewed coverage", async () => {
  await save();
  expect(fixture.rpc).toHaveBeenCalledWith("record_manual_balance", { p_account_id: id, p_amount_minor: "100000", p_date: "2026-10-01", p_reviewed: false, p_covered_transactions: null,
    p_expected_snapshot_id: null, p_expected_version: 0, p_request_id: id });
  fixture.rpc.mockClear(); fixture.timezone = "America/Los_Angeles";
  expect(await save()).toEqual({ error: "Balance date cannot be in the future" });
  expect(fixture.rpc).not.toHaveBeenCalled();
});

it.each(["KWD", "BHD", "OMR"])("keeps all three decimals of %s", async currency => {
  fixture.currency = currency;
  await save({ amount: "-0.123" });
  expect(fixture.rpc).toHaveBeenCalledWith("record_manual_balance", expect.objectContaining({ p_amount_minor: "-123" }));
});

it("saves a confirmed balance with the payments it covers, exact beyond a double, against the snapshot it was read from", async () => {
  await save({ amount: "90071992547409.93", expectedSnapshotId: id, expectedVersion: "2", reviewedActivity: "on", coveredTransactions: JSON.stringify([payment]) });
  expect(fixture.rpc).toHaveBeenCalledWith("record_manual_balance", expect.objectContaining({ p_amount_minor: "9007199254740993", p_reviewed: true, p_expected_snapshot_id: id, p_expected_version: 2,
    p_covered_transactions: [expect.objectContaining({ id, version: 0 })] }));
});

it("does not let a confirmation for yesterday stand in for today's activity", async () => {
  expect((await save({ asOf: "2026-09-30", reviewedActivity: "on", coveredTransactions: "[]" })).error).toMatch(/only to today's booked balance/);
  expect(fixture.rpc).not.toHaveBeenCalled();
});
