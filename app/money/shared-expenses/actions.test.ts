import { beforeEach, expect, it, vi } from "vitest";
import { decidePayback, undoPaybackAllocation } from "./actions";

const fixture = vi.hoisted(() => ({ decide: vi.fn(), undo: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => ({ supabase: { from: vi.fn() } }) }));
vi.mock("@/lib/finance/shared-expenses", () => ({ decideSharedPayback: fixture.decide, undoSharedPayback: fixture.undo }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const decideForm = (overrides: Record<string, string> = {}) => form({
  paymentId: id(1), paymentVersion: "3", requestId: id(2), kind: "confirm",
  shares: JSON.stringify([{ shareId: id(3), transactionVersion: 5, amountMinor: "2000" }]),
  payerPersonId: id(6), rememberSenderAs: id(6), ...overrides,
});

beforeEach(() => { fixture.decide.mockReset(); fixture.decide.mockResolvedValue(undefined); fixture.undo.mockReset(); fixture.undo.mockResolvedValue(undefined); });

it("confirms a payback with the exact shares, versions and remembered sender the owner saw", async () => {
  await decidePayback(decideForm());
  expect(fixture.decide).toHaveBeenCalledWith(expect.anything(), {
    paymentId: id(1), paymentVersion: 3, requestId: id(2), kind: "confirm",
    shares: [{ shareId: id(3), transactionVersion: 5, amountMinor: "2000" }], loans: [], payerPersonId: id(6), rememberSenderAs: id(6),
  });
});

it("sends loans next to shares in one decision", async () => {
  await decidePayback(decideForm({ shares: "[]", loans: JSON.stringify([{ itemId: id(4), amountMinor: "700" }]) }));
  expect(fixture.decide).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ shares: [], loans: [{ itemId: id(4), amountMinor: "700" }] }));
});

it("records Something else as unrelated for this payment only, without touching shares", async () => {
  await decidePayback(decideForm({ kind: "unrelated", shares: "not json", rememberSenderAs: "" }));
  expect(fixture.decide).toHaveBeenCalledWith(expect.anything(), { paymentId: id(1), paymentVersion: 3, requestId: id(2), kind: "unrelated" });
});

it("refuses a zero-amount link instead of writing it", async () => {
  await expect(decidePayback(decideForm({ shares: JSON.stringify([{ shareId: id(3), transactionVersion: 5, amountMinor: "0" }]) }))).rejects.toThrow();
  expect(fixture.decide).not.toHaveBeenCalled();
});

it("undoes one allocation against the payment version shown to the owner", async () => {
  await undoPaybackAllocation(form({ allocationId: id(4), paymentVersion: "7", requestId: id(5) }));
  expect(fixture.undo).toHaveBeenCalledWith(expect.anything(), id(4), 7, id(5));
});
