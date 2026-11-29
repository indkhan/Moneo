import { expect, it } from "vitest";
import { builtinCells, cardIdFromKey, cardWidgetKey, dashboardItems, dashboardLayoutSchema, homeLayout, phoneCells, setWidget, suggestedCells, widgetCells, widgetCellsSchema } from "@/lib/finance/dashboard";

const id = "11111111-1111-4111-8111-111111111111";

it("ignores retired artifact widgets without rejecting the saved Home layout", () => {
  expect(dashboardLayoutSchema.parse(["overview", `artifact:${id}`, "accounts"])).toEqual(["overview", "accounts"]);
  expect(dashboardLayoutSchema.safeParse(["artifact:invalid"]).success).toBe(false);
});

it("keeps saved widget order and visibility and drops unknown widgets", () => {
  expect(dashboardItems(["unknown", "accounts", "accounts", "goals"])).toEqual(["accounts", "goals"]);
  expect(dashboardItems([])).toEqual([]);
  expect(dashboardItems(null)).toContain("overview");
  expect(dashboardLayoutSchema.safeParse(["constructor"]).success).toBe(false);
  expect(dashboardLayoutSchema.safeParse(["tool:11111111-1111-4111-8111-111111111111"]).success).toBe(false);
});

it("stores artifact cards beside built-in widgets", () => {
  const key = cardWidgetKey(id.toUpperCase());
  expect(key).toBe(`card:${id}`);
  expect(cardIdFromKey(key)).toBe(id);
  expect(cardIdFromKey("accounts")).toBeNull();
  expect(dashboardItems(["accounts", key, "card:nope"])).toEqual(["accounts", key]);
  expect(dashboardLayoutSchema.safeParse([key, "goals"]).success).toBe(true);
  expect(dashboardLayoutSchema.safeParse([key, key]).success).toBe(false);
});

it("pins a widget just below the overview and unpins it", () => {
  const key = cardWidgetKey(id);
  expect(setWidget(["overview", "spending"], key, true)).toEqual(["overview", key, "spending"]);
  expect(setWidget(["spending", "goals"], key, true)).toEqual([key, "spending", "goals"]);
  expect(setWidget(["overview", key], key, true)).toEqual(["overview", key]);
  expect(setWidget(["overview", key, "goals"], key, false)).toEqual(["overview", "goals"]);
});

it("keeps saved cells only for real widgets and whole cells inside the grid", () => {
  const card = cardWidgetKey(id);
  expect(widgetCellsSchema.parse({ accounts: { w: 6, h: 4 }, [card]: { w: 12, h: 12 }, goals: { w: 13, h: 4 }, budgets: { w: 2.5, h: 3 }, recent: { w: 4 }, unknown: { w: 4, h: 4 }, history: "XL" }))
    .toEqual({ accounts: { w: 6, h: 4 }, [card]: { w: 12, h: 12 } });
  expect(widgetCellsSchema.safeParse(["accounts"]).success).toBe(false);
});

it("reads a saved layout row the way Home shows it, falling back to defaults for invalid cells and to old widths for shown widgets", () => {
  expect(homeLayout(null)).toMatchObject({ version: 0, cells: {} });
  expect(homeLayout(null)?.items).toContain("overview");
  const saved = homeLayout({ items: ["goals", "accounts", "recent"], sizes: { goals: "XL", overview: "S", recent: "XXL" }, cells: { accounts: { w: 0, h: 4 }, recent: { w: 6, h: 2 } }, version: 7 });
  expect(saved).toEqual({ items: ["goals", "accounts", "recent"], cells: { goals: { w: 12, h: builtinCells("goals").h }, recent: { w: 6, h: 2 } }, version: 7 });
  expect(widgetCells("accounts", saved?.cells ?? {})).toEqual(builtinCells("accounts"));
  expect(homeLayout({ items: ["goals", "goals"], version: 2 })).toBeNull();
});

it("sizes AI cards from their version's suggestion, or their old letter until a version has one", () => {
  expect(suggestedCells({ suggested_w: 8, suggested_h: 4 }, "S")).toEqual({ w: 8, h: 4 });
  expect(suggestedCells({ suggested_w: null, suggested_h: null }, "L")).toEqual({ w: 8, h: 5 });
  expect(suggestedCells(null, "XL")).toEqual({ w: 12, h: 5 });
});

it("puts cards seven or more columns wide across the phone and the rest at half width, keeping their height", () => {
  expect(phoneCells({ w: 7, h: 3 })).toEqual({ w: 4, h: 3 });
  expect(phoneCells({ w: 6, h: 5 })).toEqual({ w: 2, h: 5 });
});
