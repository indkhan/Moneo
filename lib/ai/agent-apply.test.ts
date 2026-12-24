import { beforeEach, expect, it, vi } from "vitest";
import { applyProposal, decideProposals } from "@/lib/ai/agent-apply";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
vi.mock("@/lib/scalable/orders", async importOriginal => { const original = await importOriginal<typeof import("@/lib/scalable/orders")>();
  return { ...original, applyScalableProposal: vi.fn(async () => { throw new original.OrderOutcomeUnknown("Scalable didn't confirm this."); }) }; });
vi.mock("@/lib/recurring/suggestions", async importOriginal => ({ ...await importOriginal<object>(), loadSuggestions: async () => ({ candidates: [], superseded: [] }) }));

type Call = { kind: "rpc" | "update" | "insert"; name: string; args: unknown; filters: unknown[][] };
function fakeContext(options: { rpc?: Record<string, { data?: unknown; error?: { message: string; code?: string } | null }>; claim?: unknown; rejected?: unknown; insertError?: { message: string; code?: string } } = {}) {
  const calls: Call[] = [];
  const supabase = {
    rpc: async (name: string, args: unknown) => { calls.push({ kind: "rpc", name, args, filters: [] }); return options.rpc?.[name] ?? { data: null, error: null }; },
    from: (table: string) => {
      const filters: unknown[][] = [];
      let write: Call | undefined;
      const query = {
        select: () => query, eq: (...args: unknown[]) => { filters.push(["eq", ...args]); return query; }, in: (...args: unknown[]) => { filters.push(["in", ...args]); return query; }, not: (...args: unknown[]) => { filters.push(["not", ...args]); return query; },
        update: (args: unknown) => { write = { kind: "update", name: table, args, filters }; calls.push(write); return query; },
        insert: async (args: unknown) => { calls.push({ kind: "insert", name: table, args, filters }); return { error: options.insertError ?? null }; },
        maybeSingle: async () => ({ data: table === "categories" ? { id: id(60) } : write && (write.args as { status: string }).status === "applying" ? options.claim ?? null : options.rejected ?? { id: "x" }, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
      };
      return query;
    },
  };
  return { calls, context: { supabase, workspace: { id: id(1), timezone: "Europe/Berlin" }, user: { id: id(2) } } as never };
}
beforeEach(() => vi.clearAllMocks());

it("refuses an own-account confirmation that names no real transaction", async () => {
  const { calls, context } = fakeContext();
  await expect(applyProposal(context, { id: id(5), kind: "own_transfer", payload: { transactionId: "not-a-row", name: "Usman Khan" } })).rejects.toThrow();
  expect(calls).toEqual([]);
});

it("creates a category limit in exact minor units and rejects invalid payloads", async () => {
  const { calls, context } = fakeContext();
  await applyProposal(context, { id: id(5), kind: "budget", payload: { categoryId: id(60), currencyCode: "EUR", limitMinor: "21000" } });
  expect(calls.find(call => call.kind === "insert")).toMatchObject({ name: "spending_plans", args: { category_id: id(60), currency_code: "EUR", limit_minor: "21000", enabled: true } });
  await expect(applyProposal(context, { id: id(5), kind: "budget", payload: { categoryId: id(60), currencyCode: "EUR", limitMinor: "12.50" } })).rejects.toThrow();
});

it("claims before applying, records failures, and rejecting writes nothing canonical", async () => {
  const claimed = fakeContext({ claim: { id: id(5), kind: "budget", payload: { categoryId: id(60), currencyCode: "EUR", limitMinor: "21000" } }, insertError: { message: "dup", code: "23505" } });
  expect(await decideProposals(claimed.context, [id(5)], "accept")).toEqual([{ id: id(5), status: "failed", error: expect.stringContaining("already exists") }]);
  expect(claimed.calls.filter(call => call.kind === "update").map(call => (call.args as { status: string }).status)).toEqual(["applying", "failed"]);
  const unclaimed = fakeContext();
  expect(await decideProposals(unclaimed.context, [id(6)], "accept")).toEqual([{ id: id(6), status: "unchanged" }]);
  expect(unclaimed.calls.some(call => call.kind === "insert" || call.kind === "rpc")).toBe(false);
  const rejected = fakeContext();
  expect(await decideProposals(rejected.context, [id(7)], "reject")).toEqual([{ id: id(7), status: "rejected" }]);
  expect(rejected.calls.map(call => call.name)).toEqual(["agent_proposals"]);
});

it("remembers “Not recurring” on the series, still dismisses stale cards, and keeps schedules on price-change dismissal", async () => {
  const series = { accountId: id(20), label: "Gym", cadence: "monthly", currencyCode: "EUR", evidence: [1, 2, 3].map(n => ({ id: id(n + 30), version: 1 })), runAnchorId: id(31), evidenceLimited: false };
  const fresh = fakeContext({ rejected: { id: id(8), conflict_key: `recurring_new:${id(31)}`, payload: { action: "confirm", series, changes: {} } } });
  expect(await decideProposals(fresh.context, [id(8)], "reject")).toEqual([{ id: id(8), status: "rejected" }]);
  expect(fresh.calls.map(call => call.name)).toEqual(["review_recurring_series_versions", "agent_proposals"]);
  expect(fresh.calls[0]).toMatchObject({ args: { p_decision: "dismissed", p_run_anchor_id: id(31) } });
  const stale = fakeContext({
    rejected: { id: id(10), conflict_key: `recurring_new:${id(31)}:quarterly`, payload: { action: "confirm", series: { ...series, cadence: "quarterly" }, changes: {} } },
    rpc: { review_recurring_series_versions: { error: { message: "Sources already belong to another cadence" } } },
  });
  expect(await decideProposals(stale.context, [id(10)], "reject")).toEqual([{ id: id(10), status: "rejected" }]);
  const price = fakeContext({ rejected: { id: id(9), conflict_key: `recurring_price:${id(32)}`, payload: { action: "confirm", series, changes: { amountMinor: "-1299" } } } });
  await decideProposals(price.context, [id(9)], "reject");
  expect(price.calls.some(call => call.kind === "rpc")).toBe(false);
});

it("never accepts Scalable orders in bulk, and never reopens one Scalable may have placed", async () => {
  const bulk = fakeContext();
  await decideProposals(bulk.context, [id(40), id(41)], "accept");
  expect(bulk.calls.filter(call => call.kind === "update").every(call => call.filters.some(filter => filter[0] === "not" && filter[1] === "kind" && String(filter[3]).includes("scalable_order")))).toBe(true);
  const lost = fakeContext({ claim: { id: id(42), kind: "scalable_order", payload: {} } });
  expect(await decideProposals(lost.context, [id(42)], "accept")).toEqual([{ id: id(42), status: "unknown", error: "Scalable didn't confirm this." }]);
  expect(lost.calls.filter(call => call.kind === "update").map(call => (call.args as { status?: string }).status)).toEqual(["applying", undefined]);
});
