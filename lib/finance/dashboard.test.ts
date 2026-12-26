import { expect, it } from "vitest";
import { PREVIEW_COLUMN, spanPixels } from "@/lib/home-pack";
import { CARD_SMALLEST, HOME_COLUMNS, cardIdFromKey, cardWidgetKey, dashboardItems, dashboardLayoutSchema, homeLayout, phoneCells, setWidget, suggestedCells, widgetCells } from "@/lib/finance/expenditure";

const id = "11111111-1111-4111-8111-111111111111", card = `card:${id}`, other = "card:22222222-2222-4222-8222-222222222222";

it("drops the built-in widgets of earlier versions without rejecting the saved layout", () => {
  expect(dashboardLayoutSchema.parse(["overview", `artifact:${id}`, card, "accounts"])).toEqual([card]);
  expect(dashboardLayoutSchema.safeParse(["artifact:invalid"]).success).toBe(false);
  expect(dashboardLayoutSchema.safeParse(["constructor"]).success).toBe(false);
  expect(dashboardLayoutSchema.safeParse([card, card]).success).toBe(false);
});

it("reads a card's key whatever its case, and nothing else", () => {
  expect(cardWidgetKey(id.toUpperCase())).toBe(card);
  expect(cardIdFromKey(card)).toBe(id);
  expect(cardIdFromKey("accounts")).toBeNull();
  expect(dashboardItems([card, "card:nope", card])).toEqual([card]);
});

it("pins a new card first, once, and unpins it", () => {
  expect(setWidget([other], card, true)).toEqual([card, other]);
  expect(setWidget([other, card], card, true)).toEqual([other, card]);
  expect(setWidget([other, card], card, false)).toEqual([other]);
});

it("reads a saved layout, falling back to defaults for cells outside the grid and dropping customizations it cannot read", () => {
  expect(homeLayout(null)).toEqual({ items: [], cells: {}, custom: {}, version: 0 });
  const saved = homeLayout({ items: [card, other], cells: { [card]: { w: 13, h: 4 }, [other]: { w: 6, h: 2 }, accounts: { w: 4, h: 4 } }, custom: { [card]: { parts: { trend: "pin" }, chart: "bar" }, [other]: { chart: "pie" }, recent: { accent: "blue" } }, version: 7 });
  expect(saved).toEqual({ items: [card, other], cells: { [other]: { w: 6, h: 2 } }, custom: { [card]: { parts: { trend: "pin" }, chart: "bar" } }, version: 7 });
  expect(widgetCells(card, saved?.cells ?? {}, { w: 8, h: 4 })).toEqual({ w: 8, h: 4 });
  expect(homeLayout({ items: [card, card], version: 2 })).toBeNull();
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
