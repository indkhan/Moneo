import { beforeEach, expect, it, vi } from "vitest";
import { requireWorkspace } from "@/lib/auth";
import { splitTransaction } from "./actions";

const fixture = vi.hoisted(() => ({
  rpc: vi.fn(), people: vi.fn(), create: vi.fn(), refresh: vi.fn(), redirect: vi.fn((url: string) => { throw new Error(url); }),
}));
vi.mock("@/lib/auth", () => ({ requireWorkspace: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: fixture.redirect, unstable_rethrow: (error: unknown) => { throw error; } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/finance/shared-expenses", () => ({ listSharedExpensePeople: fixture.people, createSharedExpensePerson: fixture.create }));
vi.mock("@/lib/organize/shared-payback-review", () => ({ refreshSharedPaybacksAfterOwnerChange: fixture.refresh }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sara = id(81), ali = id(82), dining = id(60);
function client() {
  return {
    rpc: fixture.rpc,
    from: () => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { amount_minor: "-9000", currency_code: "EUR" }, error: null }) };
      return query;
    },
  };
}
function form(children: unknown) {
  const data = new FormData();
  data.set("id", id(1)); data.set("version", "3"); data.set("requestId", id(2)); data.set("confirmed", "true"); data.set("query", "");
  data.set("children", JSON.stringify(children));
  return data;
}
const peopleChildren = [
  { amount: "-30.00", categoryId: dining, note: "" },
  { amount: "-30.00", categoryId: null, note: "", personName: "Ali" },
  { amount: "-30.00", categoryId: null, note: "", personId: sara },
];

beforeEach(() => {
  vi.clearAllMocks();
  fixture.redirect.mockImplementation((url: string) => { throw new Error(url); });
  vi.mocked(requireWorkspace).mockResolvedValue({ supabase: client(), workspace: { id: id(10) } } as never);
  fixture.rpc.mockResolvedValue({ error: null });
  fixture.people.mockResolvedValue([{ id: sara, name: "Sara" }]);
  fixture.create.mockResolvedValue({ id: ali, name: "Ali" });
  fixture.refresh.mockResolvedValue(undefined);
});

it("saves a people split through the existing split, creating the new contact inline, then rechecks paybacks once", async () => {
  await expect(splitTransaction(form(peopleChildren))).rejects.toThrow(`/money/transactions?&transaction=${id(1)}`);
  expect(fixture.create).toHaveBeenCalledWith(expect.anything(), "Ali");
  expect(fixture.rpc).toHaveBeenCalledWith("split_transaction", expect.objectContaining({
    p_transaction_id: id(1), p_expected_version: 3,
    p_children: [
      { amount_minor: "-3000", category_id: dining, note: "" },
      { amount_minor: "-3000", category_id: null, note: "", person_id: ali },
      { amount_minor: "-3000", category_id: null, note: "", person_id: sara },
    ],
  }));
  expect(fixture.refresh).toHaveBeenCalledTimes(1);
  expect(fixture.refresh).toHaveBeenCalledWith(id(10), { personIds: [ali, sara] });
});

it("keeps a saved split saved when the payback recheck fails, and says so on the redirect", async () => {
  fixture.refresh.mockRejectedValue(new Error("recheck unavailable"));
  await expect(splitTransaction(form(peopleChildren))).rejects.toThrow(/paybackRefresh=failed/);
  expect(fixture.rpc).toHaveBeenCalledWith("split_transaction", expect.anything());
});

it("refuses the same person twice before anything is written", async () => {
  const duplicated = [
    { amount: "-30.00", categoryId: null, note: "" },
    { amount: "-30.00", categoryId: null, note: "", personName: "Ali" },
    { amount: "-30.00", categoryId: null, note: "", personName: "ali" },
  ];
  await expect(splitTransaction(form(duplicated))).rejects.toThrow(/once/);
  expect(fixture.create).not.toHaveBeenCalled();
  expect(fixture.rpc).not.toHaveBeenCalled();
  expect(fixture.refresh).not.toHaveBeenCalled();
});

it("rejects split amounts that don't add up before creating a contact", async () => {
  await expect(splitTransaction(form([...peopleChildren, { amount: "-0.01", categoryId: null, note: "" }]))).rejects.toThrow(/exactly equal/);
  expect(fixture.create).not.toHaveBeenCalled();
  expect(fixture.rpc).not.toHaveBeenCalled();
});

it("leaves an ordinary category split untouched, with no person lookups or recheck", async () => {
  const categoriesOnly = [
    { amount: "-45.00", categoryId: dining, note: "" },
    { amount: "-45.00", categoryId: null, note: "" },
  ];
  await expect(splitTransaction(form(categoriesOnly))).rejects.toThrow(/transaction=/);
  expect(fixture.people).not.toHaveBeenCalled();
  expect(fixture.refresh).not.toHaveBeenCalled();
  expect(fixture.rpc).toHaveBeenCalledWith("split_transaction", expect.objectContaining({
    p_children: [
      { amount_minor: "-4500", category_id: dining, note: "" },
      { amount_minor: "-4500", category_id: null, note: "" },
    ],
  }));
});
