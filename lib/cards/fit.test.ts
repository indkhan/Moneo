import { describe, expect, it } from "vitest";
import { canFold, fit, foldRows, growHint, LIST_FOOTER, PART_GAP, smallestHeight, withChoices, type PartSizing } from "./fit";

const headline: PartSizing = { id: "head", priority: "always", base: 60 };
const chart: PartSizing = { id: "chart", priority: "room", base: 0, grow: { min: 80, max: 200 } };
const rows = (count: number, folds = false): PartSizing => ({ id: "rows", priority: "room", base: 0, lists: [{ rows: count, rowHeight: 30, folds }] });
const heights = (parts: PartSizing[], width: number, height: number) => Object.fromEntries(fit(parts, width, height).columns.flat().map(placed => [placed.id, placed.height]));

describe("breakdown lists fold hidden rows into Other", () => {
  it("sums the hidden rows exactly in minor units, past what a float can hold", () => {
    const shown = foldRows([
      { label: "Rent", minor: "120000", currency: "EUR", share: 0.5 },
      { label: "Fund", minor: "9007199254740993", currency: "EUR", share: 0.25 },
      { label: "Food", minor: 7, currency: "EUR", share: 0.125 },
      { label: "Fees", minor: "-2", currency: "EUR", share: 0.125 },
    ], 2);
    expect(shown.rows.map(row => row.label)).toEqual(["Rent"]);
    expect(shown.other).toEqual({ count: 3, minor: 9007199254740998n, currency: "EUR", share: 0.5 });
  });

  it("only folds rows that share one currency, carry typed minor units and all or none have a share of one total", () => {
    expect(canFold([{ minor: "100", currency: "EUR" }, { minor: 5, currency: "EUR" }])).toBe(true);
    expect(canFold([{ minor: "100", currency: "EUR" }, { minor: "5", currency: "USD" }])).toBe(false);
    expect(canFold([{ minor: "100", currency: "EUR" }, { currency: "EUR" }])).toBe(false);
    expect(canFold([{ minor: 1.5, currency: "EUR" }, { minor: "5", currency: "EUR" }])).toBe(false);
    expect(canFold([{ minor: "100", currency: "EUR", share: 0.9 }, { minor: "5", currency: "EUR" }])).toBe(false);
    expect(canFold([{ minor: "600", currency: "EUR", share: 0.6 }, { minor: "400", currency: "EUR", share: 0.4 }])).toBe(true);
    expect(canFold([{ minor: "600", currency: "EUR", share: 1 }, { minor: "400", currency: "EUR", share: 0.67 }, { minor: "300", currency: "EUR", share: 0.5 }])).toBe(false);
  });

  it("gives a folding list the row Other takes instead of a footer line", () => {
    const [folding] = fit([rows(9, true)], 300, 4 * 30).columns.flat();
    const [feed] = fit([rows(9)], 300, 4 * 30).columns.flat();
    expect(folding?.rows).toEqual([4]);
    expect(feed?.rows).toEqual([Math.floor((4 * 30 - LIST_FOOTER) / 30)]);
  });
});

describe("fitting parts into a card", () => {
  it("keeps an always part while it fits, even when a room part comes first, and never shows a part below its minimum", () => {
    const parts = [rows(3), headline];
    expect(fit(parts, 300, 60).hidden).toEqual(["rows"]);
    expect(fit([headline], 300, 59).hidden).toEqual(["head"]);
    expect(fit([headline, chart], 300, 60 + PART_GAP + 79).hidden).toEqual(["chart"]);
  });

  it("gives leftover height to list rows before a chart grows, and never past the chart's maximum", () => {
    const parts = [headline, chart, rows(10)];
    const room = 60 + 80 + 300 + 2 * PART_GAP;
    expect(heights(parts, 300, room - 10)).toEqual({ head: 60, chart: 80, rows: 9 * 30 + LIST_FOOTER });
    expect(heights(parts, 300, room)).toEqual({ head: 60, chart: 80, rows: 300 });
    expect(heights(parts, 300, room + 1000)).toEqual({ head: 60, chart: 200, rows: 300 });
  });

  it("finds the smallest height at which every always part fits", () => {
    const parts = [headline, { ...rows(5), priority: "always" as const }];
    const body = (cells: number) => cells * 56 + (cells - 1) * 12 - 52;
    expect(smallestHeight(parts, 300, body)).toBe(3);
    expect(growHint(parts, 300, body(3), 68)).toEqual({ parts: [], rows: 2 });
  });

  it("moves side parts to a second column only on a wide card", () => {
    const parts = [headline, { ...rows(3), side: true }];
    expect(fit(parts, 600, 200).columns.map(column => column.map(placed => placed.id))).toEqual([["head"], ["rows"]]);
    expect(fit(parts, 400, 200).columns.map(column => column.map(placed => placed.id))).toEqual([["head", "rows"]]);
  });
});

describe("the owner's pins and hides", () => {
  const body = (cells: number) => cells * 56 + (cells - 1) * 12 - 52;
  const extra: PartSizing = { id: "extra", priority: "large", base: 200 };

  it("keeps a pinned part like an always part, even one meant only for large cards, and grows the smallest size to fit it", () => {
    const parts = [headline, extra];
    expect(fit(parts, 300, 400).hidden).toEqual(["extra"]);
    const pinned = withChoices(parts, { extra: "pin" });
    expect(fit(pinned, 300, 400).hidden).toEqual([]);
    expect(fit(pinned, 300, 200).hidden).toEqual(["extra"]);
    expect(smallestHeight(parts, 300, body)).toBe(2);
    expect(smallestHeight(pinned, 300, body)).toBe(5);
  });

  it("never shows a hidden part, even an always part with room to spare, and drops it from the smallest size", () => {
    const parts = [headline, { ...rows(5), priority: "always" as const }];
    const hidden = withChoices(parts, { rows: "hide" });
    expect(fit(hidden, 300, 2000).columns.flat().map(placed => placed.id)).toEqual(["head"]);
    expect(smallestHeight(parts, 300, body)).toBe(3);
    expect(smallestHeight(hidden, 300, body)).toBe(2);
  });
});
