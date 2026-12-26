import { beforeEach, expect, it, vi } from "vitest";
import { categorizeGroups, skipUncategorized } from "./actions";

const fixture = vi.hoisted(() => ({ rpc: vi.fn(), suggestions: vi.fn(), upsert: vi.fn(), update: vi.fn(), existingCategory: null as { id: string; name: string } | null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => ({ supabase: { rpc: fixture.rpc,
  from: (table: string) => ({
    select: () => ({ eq: () => ({
      in: async (_column: string, ids: string[]) => ({ data: ids.map(id => ({ id, version: 2 })), error: null }),
      ilike: () => ({ limit: () => ({ maybeSingle: async () => ({ data: fixture.existingCategory, error: null }) }) }),
    }) }),
    update: (...args: unknown[]) => ({ eq: async (...filter: unknown[]) => { fixture.update(table, ...args, ...filter); return { error: null }; } }),
    upsert: (...args: unknown[]) => { fixture.upsert(table, ...args); return { select: () => ({ single: async () => ({ data: { id: "00000000-0000-4000-8000-000000000009", name: (args[0] as { name: string }).name }, error: null }) }) }; },
  }) }, workspace: { id: "owned" } }) }));
vi.mock("@/lib/import/organization-loader", () => ({ loadOrganizationSuggestions: fixture.suggestions }));
vi.mock("@/lib/finance/shared-expenses", () => ({ loadLoanPayoutIds: vi.fn() }));

const row = { id: "00000000-0000-4000-8000-000000000001", version: 1 };
const group = { rows: [row], categoryId: "00000000-0000-4000-8000-000000000002", key: "coffee shop" };

beforeEach(() => {
  fixture.existingCategory = null;
  fixture.upsert.mockReset();
  fixture.rpc.mockReset().mockResolvedValue({ data: { id: "review", batchId: "00000000-0000-4000-8000-00000000000b" }, error: null });
  fixture.suggestions.mockReset().mockResolvedValue({ proposals: [{ transactionId: row.id, version: 1, descriptionKey: "coffee shop", evidence: [] }] });
});

it("saves no rule unless the person asks for future entries", async () => {
  expect(await categorizeGroups([group])).toMatchObject({ applied: { "coffee shop": 1 }, error: undefined });
  expect(fixture.rpc).toHaveBeenCalledWith("create_organization_review", expect.objectContaining({ p_rule_key: null }));
  expect(fixture.rpc).toHaveBeenCalledWith("apply_organization_review", { p_review_id: "review", p_save_rule: false });
});

it("saves the rule when asked", async () => {
  await categorizeGroups([group], true);
  expect(fixture.rpc).toHaveBeenCalledWith("create_organization_review", expect.objectContaining({ p_rule_key: "coffee shop" }));
  expect(fixture.rpc).toHaveBeenCalledWith("apply_organization_review", { p_review_id: "review", p_save_rule: true });
});

it("creates a typed new category once, returns it, and reuses existing ones case-insensitively", async () => {
  const rest = { rows: group.rows, key: group.key };
  expect(await categorizeGroups([{ ...rest, newCategory: " Pets " }])).toMatchObject({ applied: { "coffee shop": 1 }, categories: [{ id: "00000000-0000-4000-8000-000000000009", name: "Pets" }], error: undefined });
  expect(fixture.upsert).toHaveBeenCalledWith("categories", { workspace_id: "owned", name: "Pets" }, { onConflict: "workspace_id,name" });
  expect(fixture.rpc).toHaveBeenCalledWith("create_organization_review", expect.objectContaining({ p_patch: { category_id: "00000000-0000-4000-8000-000000000009" } }));
  fixture.upsert.mockClear();
  fixture.existingCategory = { id: "00000000-0000-4000-8000-000000000009", name: "Pets" };
  expect(await categorizeGroups([{ ...rest, newCategory: "pets" }])).toMatchObject({ applied: { "coffee shop": 1 }, error: undefined });
  expect(fixture.upsert).not.toHaveBeenCalled();
});

it("refuses a group with neither a category nor a new name", async () => {
  const rest = { rows: group.rows, key: group.key };
  expect((await categorizeGroups([rest])).error).toBeDefined();
  expect(fixture.rpc).not.toHaveBeenCalled();
});

it("categorizes every row of a group, including ones the organizer would not propose (#230)", async () => {
  const owned = { id: "00000000-0000-4000-8000-000000000003", version: 4 };
  const result = await categorizeGroups([{ ...group, rows: [row, owned] }]);
  expect(fixture.rpc).toHaveBeenCalledWith("create_organization_review", expect.objectContaining({ p_rows: [row, owned] }));
  expect(result.applied).toEqual({ "coffee shop": 2 });
});

it("remembers Skip all so the Home card stays hidden until new rows arrive", async () => {
  expect(await skipUncategorized()).toBeUndefined();
  expect(fixture.update).toHaveBeenCalledWith("workspace_settings", { uncategorized_skipped_at: expect.any(String) }, "workspace_id", "owned");
});
