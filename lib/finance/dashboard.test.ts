import { expect, it } from "vitest";
import { PREVIEW_COLUMN, spanPixels } from "@/lib/home-pack";
import { builtinCells, CARD_SMALLEST, HOME_COLUMNS, cardIdFromKey, cardWidgetKey, dashboardItems, dashboardLayoutSchema, homeLayout, phoneCells, setWidget, suggestedCells, widgetCells, widgetCellsSchema } from "@/lib/finance/dashboard";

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

it("reads a saved layout row the way Home shows it, falling back to defaults for invalid cells and dropping invalid card customizations", () => {
  expect(homeLayout(null)).toMatchObject({ version: 0, cells: {} });
  expect(homeLayout(null)?.items).toContain("overview");
  const card = "card:00000000-0000-4000-8000-000000000001", broken = "card:00000000-0000-4000-8000-000000000002";
  const custom = { [card]: { parts: { trend: "pin" }, chart: "bar" }, [broken]: { chart: "pie" }, recent: { accent: "blue" } };
  const saved = homeLayout({ items: ["goals", "accounts", "recent"], cells: { accounts: { w: 0, h: 4 }, recent: { w: 6, h: 2 } }, custom, version: 7 });
  expect(saved).toEqual({ items: ["goals", "accounts", "recent"], cells: { recent: { w: 6, h: 2 } }, custom: { [card]: { parts: { trend: "pin" }, chart: "bar" } }, version: 7 });
  expect(widgetCells("accounts", saved?.cells ?? {})).toEqual(builtinCells("accounts"));
  expect(homeLayout({ items: ["goals", "goals"], version: 2 })).toBeNull();
});

it("sizes AI cards from their version's suggestion, or the default until a version has one", () => {
  expect(suggestedCells({ suggested_w: 8, suggested_h: 4 })).toEqual({ w: 8, h: 4 });
  expect(suggestedCells({ suggested_w: null, suggested_h: null })).toEqual({ w: 6, h: 5 });
  expect(suggestedCells(null)).toEqual({ w: 6, h: 5 });
});

it("never draws a card on a phone narrower than its smallest desktop width, and keeps its height", () => {
  for (let w = CARD_SMALLEST.w; w <= HOME_COLUMNS; w++) {
    const phone = phoneCells({ w, h: 5 });
    expect(phone.h).toBe(5);
    expect(spanPixels(phone.w, PREVIEW_COLUMN.phone)).toBeGreaterThanOrEqual(spanPixels(CARD_SMALLEST.w, PREVIEW_COLUMN.desktop));
  }
});
