import type { PartChoice } from "@/lib/widget-custom";

export type Priority = "always" | "room" | "large";
export type ListMode = "breakdown" | "feed";
export type ListSizing = { rows: number; rowHeight: number; folds: boolean };
export type PartSizing = {
  id: string; priority: Priority; side?: boolean;
  base: number;
  lists?: ListSizing[];
  grow?: { min: number; max: number };
};
export type Placed = { id: string; height: number; rows: number[] };
export type Fitted = { wide: boolean; columns: Placed[][]; hidden: string[] };

export const PART_GAP = 12;
export const COLUMN_GAP = 20;
export const LIST_FOOTER = 20;
export const WIDE_FROM = 470;
export const FULL_GROW = 240;
const MAIN_SHARE = 1.35 / 2.35;
const PRIORITIES: Priority[] = ["always", "room", "large"];

export function fitColumns(width: number, parts: { side?: boolean }[]) {
  const wide = width >= WIDE_FROM && parts.some(part => part.side);
  if (!wide) return { wide, widths: [width] };
  const main = Math.floor((width - COLUMN_GAP) * MAIN_SHARE);
  return { wide, widths: [main, width - COLUMN_GAP - main] };
}

export const minRows = (list: ListSizing) => list.folds ? Math.min(list.rows, 2) : Math.min(list.rows, 1);

export function listHeight(list: ListSizing, rows: number) {
  if (rows >= list.rows) return list.rows * list.rowHeight;
  return rows * list.rowHeight + (list.folds ? 0 : LIST_FOOTER);
}

const content = (part: PartSizing, rows: number[]) => part.base + (part.lists ?? []).reduce((sum, list, index) => sum + listHeight(list, rows[index] ?? 0), 0);

type Slot = { part: PartSizing; rows: number[]; grown: number };
const slotHeight = (slot: Slot) => Math.max(content(slot.part, slot.rows), slot.grown);

function fitColumn(parts: PartSizing[], height: number, large: boolean): Placed[] {
  const slots = new Map<PartSizing, Slot>();
  let used = 0;
  for (const priority of PRIORITIES) {
    if (priority === "large" && !large) continue;
    for (const part of parts) {
      if (part.priority !== priority) continue;
      const slot = { part, rows: (part.lists ?? []).map(minRows), grown: part.grow?.min ?? 0 };
      const need = slotHeight(slot) + (slots.size ? PART_GAP : 0);
      if (used + need > height) continue;
      slots.set(part, slot);
      used += need;
    }
  }
  let left = height - used;
  const shown = parts.flatMap(part => slots.get(part) ?? []);
  for (const slot of shown) (slot.part.lists ?? []).forEach((list, index) => {
    const before = slotHeight(slot);
    for (let rows = list.rows; rows > (slot.rows[index] ?? 0); rows--) {
      const trial = slot.rows.map((current, at) => at === index ? rows : current);
      const cost = Math.max(content(slot.part, trial), slot.grown) - before;
      if (cost > left) continue;
      slot.rows = trial;
      left -= cost;
      break;
    }
  });
  let growing = shown.filter(slot => slot.part.grow && slotHeight(slot) < (slot.part.grow.max));
  if (!Number.isFinite(left)) for (const slot of growing) slot.grown = Math.max(slotHeight(slot), Number.isFinite(slot.part.grow?.max) ? slot.part.grow?.max ?? 0 : FULL_GROW);
  else while (growing.length && left > 0) {
    const share = Math.floor(left / growing.length);
    if (!share) break;
    for (const slot of growing) {
      const before = slotHeight(slot);
      slot.grown = Math.min(slot.part.grow?.max ?? Infinity, before + share);
      left -= slotHeight(slot) - before;
    }
    growing = growing.filter(slot => slotHeight(slot) < (slot.part.grow?.max ?? Infinity));
  }
  return shown.map(slot => ({ id: slot.part.id, height: slotHeight(slot), rows: slot.rows }));
}

export function withChoices(parts: PartSizing[], choices: Partial<Record<string, PartChoice>> = {}): PartSizing[] {
  return parts.flatMap(part => choices[part.id] === "hide" ? [] : choices[part.id] === "pin" ? [{ ...part, priority: "always" as const }] : [part]);
}

export function fit(parts: PartSizing[], width: number, height: number): Fitted {
  const { wide } = fitColumns(width, parts);
  const large = width >= WIDE_FROM;
  const columns = wide ? [fitColumn(parts.filter(part => !part.side), height, large), fitColumn(parts.filter(part => part.side), height, large)] : [fitColumn(parts, height, large)];
  const shown = new Set(columns.flat().map(placed => placed.id));
  return { wide, columns, hidden: parts.filter(part => !shown.has(part.id)).map(part => part.id) };
}

export function smallestHeight(parts: PartSizing[], width: number, bodyHeight: (cells: number) => number, most = 12) {
  for (let cells = 1; cells <= most; cells++) {
    const { hidden } = fit(parts, width, bodyHeight(cells));
    if (!parts.some(part => part.priority === "always" && hidden.includes(part.id))) return cells;
  }
  return most;
}

const shownRows = (fitted: Fitted) => fitted.columns.flat().reduce((sum, placed) => sum + placed.rows.reduce((total, rows) => total + rows, 0), 0);

export function growHint(parts: PartSizing[], width: number, height: number, step: number) {
  const now = fit(parts, width, height), next = fit(parts, width, height + step);
  const shown = new Set(now.columns.flat().map(placed => placed.id));
  return { parts: next.columns.flat().filter(placed => !shown.has(placed.id)).map(placed => placed.id), rows: Math.max(0, shownRows(next) - shownRows(now)) };
}

export type FoldRow = { minor?: string | number; currency?: string; share?: number };
export type Other = { count: number; minor: bigint; currency: string; share?: number };

const INTEGER = /^-?\d+$/;
const WHOLE = 1.001;
const typedMinor = (row: FoldRow) => typeof row.minor === "number" ? Number.isSafeInteger(row.minor) : typeof row.minor === "string" && INTEGER.test(row.minor);

export function canFold(rows: FoldRow[]) {
  const first = rows[0];
  if (!first?.currency) return false;
  const shares = rows.filter(row => row.share !== undefined).length;
  const ofOneTotal = shares === 0 || (shares === rows.length && rows.reduce((sum, row) => sum + (row.share ?? 0), 0) <= WHOLE);
  return rows.every(row => typedMinor(row) && row.currency === first.currency) && ofOneTotal;
}

export function foldRows<Row extends FoldRow>(rows: Row[], budget: number): { rows: Row[]; other: Other | null } {
  if (budget >= rows.length) return { rows, other: null };
  const kept = rows.slice(0, Math.max(0, budget - 1)), rest = rows.slice(kept.length);
  const currency = rest[0]?.currency ?? "";
  const shares = rest.every(row => row.share !== undefined);
  return { rows: kept, other: {
    count: rest.length, currency,
    minor: rest.reduce((sum, row) => sum + BigInt(row.minor ?? 0), 0n),
    ...(shares ? { share: Math.min(1, rest.reduce((sum, row) => sum + (row.share ?? 0), 0)) } : {}),
  } };
}
