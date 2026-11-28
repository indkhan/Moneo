import { describe, expect, it } from "vitest";
import { packHome, type PackItem } from "./home-pack";

const item = (key: string, w: number, h: number): PackItem => ({ key, w, h });
const at = (packed: ReturnType<typeof packHome>) => Object.fromEntries(packed.map(card => [card.key, [card.x, card.y]]));

describe("packing Home cards", () => {
  it("places cards in saved order, so a later card never moves an earlier one", () => {
    const saved = [item("worth", 6, 4), item("flow", 6, 3), item("bills", 12, 2), item("goals", 4, 1)];
    expect(at(packHome(saved, 12))).toEqual({ worth: [0, 0], flow: [6, 0], bills: [0, 4], goals: [6, 3] });
    expect(at(packHome(saved.slice(0, 2), 12))).toEqual({ worth: [0, 0], flow: [6, 0] });
  });

  it("never overlaps two cards and keeps every card inside the columns", () => {
    const packed = packHome([item("a", 7, 3), item("b", 5, 5), item("c", 4, 2), item("d", 12, 1), item("e", 3, 4), item("f", 20, 2)], 12);
    const cells = packed.flatMap(card => Array.from({ length: card.w * card.h }, (_, index) => `${card.x + index % card.w},${card.y + Math.floor(index / card.w)}`));
    expect(new Set(cells).size).toBe(cells.length);
    expect(packed.every(card => card.x >= 0 && card.x + card.w <= 12)).toBe(true);
  });

  it("returns cards in the order they appear on screen, so focus and screen readers follow what the owner sees", () => {
    const packed = packHome([item("wide", 8, 4), item("full", 12, 2), item("small", 4, 2)], 12);
    expect(packed.map(card => card.key)).toEqual(["wide", "small", "full"]);
  });
});
