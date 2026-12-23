import { beforeEach, expect, it, vi } from "vitest";
const fixture = vi.hoisted(() => ({ writes: [] as { op: string; values: Record<string, unknown>; version?: unknown }[], result: { data: { version: 4 } as unknown, error: null as unknown } }));
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => ({ workspace: { id: "workspace" }, supabase: { from: () => {
  let write: (typeof fixture.writes)[number];
  const query = {
    insert: (values: Record<string, unknown>) => { write = { op: "insert", values }; fixture.writes.push(write); return query; },
    update: (values: Record<string, unknown>) => { write = { op: "update", values }; fixture.writes.push(write); return query; },
    eq: (column: string, value: unknown) => { if (column === "version") write.version = value; return query; },
    select: () => query, single: async () => fixture.result, maybeSingle: async () => fixture.result,
  };
  return query;
} } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
import { refresh, revalidatePath } from "next/cache";
import { saveHomeLayout } from "./dashboard-actions";

beforeEach(() => { fixture.writes = []; fixture.result = { data: { version: 4 }, error: null }; vi.mocked(revalidatePath).mockClear(); vi.mocked(refresh).mockClear(); });

const CARD = "card:00000000-0000-4000-8000-000000000001", HIDDEN = "card:00000000-0000-4000-8000-000000000002", OTHER = "card:00000000-0000-4000-8000-000000000003";

it("saves the grid's order, cells and card customizations against the version it loaded, keeping a hidden card's choices, without re-rendering Home", async () => {
  const custom = { [CARD]: { parts: { chart: "pin", list: "hide" }, chart: "bar", accent: "blue" }, [HIDDEN]: { chart: "area" }, accounts: { chart: "bar" } };
  await expect(saveHomeLayout(3, [CARD, OTHER, "overview"], { [CARD]: { w: 6, h: 4 }, [OTHER]: { w: 20, h: 4 }, unknown: { w: 4, h: 4 } }, custom)).resolves.toEqual({ version: 4 });
  expect(fixture.writes).toEqual([{ op: "update", values: expect.objectContaining({ items: [CARD, OTHER], cells: { [CARD]: { w: 6, h: 4 } },
    custom: { [CARD]: { parts: { chart: "pin", list: "hide" }, chart: "bar", accent: "blue" }, [HIDDEN]: { chart: "area" } }, version: 4 }), version: 3 }]);
  expect(revalidatePath).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it("refreshes Home only when a widget was added, so its content arrives", async () => {
  await saveHomeLayout(3, [CARD, OTHER], {}, {}, true);
  expect(refresh).toHaveBeenCalledOnce();
});

it("creates the first layout and reports another tab's save instead of overwriting it", async () => {
  fixture.result = { data: { version: 1 }, error: null };
  await expect(saveHomeLayout(0, [CARD], {}, {})).resolves.toEqual({ version: 1 });
  expect(fixture.writes[0]).toMatchObject({ op: "insert", values: { workspace_id: "workspace", items: [CARD], cells: {} } });
  fixture.result = { data: null, error: { code: "23505" } };
  await expect(saveHomeLayout(0, [CARD], {}, {})).resolves.toEqual({ error: "Today changed in another tab" });
  fixture.result = { data: null, error: null };
  await expect(saveHomeLayout(2, [CARD], {}, {})).resolves.toEqual({ error: "Today changed in another tab" });
});

it("rejects widgets that do not exist or appear twice", async () => {
  await expect(saveHomeLayout(1, [CARD, CARD], {}, {})).rejects.toThrow();
  await expect(saveHomeLayout(1, ["constructor"], {}, {})).rejects.toThrow();
  expect(fixture.writes).toEqual([]);
});
