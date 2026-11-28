import { z } from "zod";

export const BUILTIN_WIDGETS = { overview: "Net worth", insights: "Weekly briefing", upcoming: "Coming up", spending: "Cash flow over six months, with where money came from and went",
  budgets: "Budgets", accounts: "Accounts", agents: "Agent team", history: "History of recent changes", recent: "Recent transactions", planning: "Available funds by account", goals: "Goals" };
const DEFAULT_WIDGETS = ["overview", "insights", "upcoming", "spending", "budgets", "accounts", "agents", "history"];
const CARD_KEY = /^card:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const isWidgetKey = (key: string) => Object.hasOwn(BUILTIN_WIDGETS, key) || CARD_KEY.test(key);
export const dashboardLayoutSchema = z.array(z.string()).max(50)
  .transform(items => items.filter(key => !/^artifact:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)))
  .pipe(z.array(z.string().refine(isWidgetKey)).refine(items => new Set(items).size === items.length, "Widgets must be unique"));

export const cardWidgetKey = (id: string) => `card:${id.toLowerCase()}`;
export const cardIdFromKey = (key: string) => CARD_KEY.exec(key)?.[1] ?? null;

export const defaultHomeItems = () => [...DEFAULT_WIDGETS];

export function dashboardItems(saved: string[] | null) {
  return [...new Set(saved ?? DEFAULT_WIDGETS)].filter(isWidgetKey);
}

export function setWidget(items: string[], key: string, on: boolean) {
  if (!on) return items.filter(item => item !== key);
  if (items.includes(key)) return items;
  const at = items.indexOf("overview") + 1;
  return [...items.slice(0, at), key, ...items.slice(at)];
}

export const HOME_COLUMNS = 12;
export const HOME_ROWS = 12;
export const PHONE_COLUMNS = 4;
export const PHONE_FULL_FROM = 7;
export type Cells = { w: number; h: number };
export const cellsSchema = z.object({ w: z.number().int().min(1).max(HOME_COLUMNS), h: z.number().int().min(1).max(HOME_ROWS) });

type BuiltinWidget = keyof typeof BUILTIN_WIDGETS;
export const isBuiltinWidget = (key: string): key is BuiltinWidget => Object.hasOwn(BUILTIN_WIDGETS, key);
const BUILTIN_CELLS: Record<BuiltinWidget, { cells: Cells; smallest: Cells }> = {
  overview: { cells: { w: 8, h: 7 }, smallest: { w: 6, h: 5 } },
  insights: { cells: { w: 8, h: 5 }, smallest: { w: 6, h: 3 } },
  upcoming: { cells: { w: 4, h: 7 }, smallest: { w: 3, h: 3 } },
  spending: { cells: { w: 8, h: 6 }, smallest: { w: 6, h: 5 } },
  budgets: { cells: { w: 4, h: 5 }, smallest: { w: 3, h: 3 } },
  accounts: { cells: { w: 4, h: 6 }, smallest: { w: 3, h: 3 } },
  agents: { cells: { w: 6, h: 4 }, smallest: { w: 4, h: 3 } },
  history: { cells: { w: 6, h: 4 }, smallest: { w: 4, h: 3 } },
  recent: { cells: { w: 6, h: 5 }, smallest: { w: 4, h: 3 } },
  planning: { cells: { w: 4, h: 5 }, smallest: { w: 3, h: 3 } },
  goals: { cells: { w: 4, h: 4 }, smallest: { w: 3, h: 3 } },
};
const CARD_SMALLEST: Cells = { w: 3, h: 3 };
const LETTER_COLUMNS: Record<string, number> = { S: 4, M: 6, L: 8, XL: 12 };
export const LEGACY_CARD_ROWS = 5;

export const builtinCells = (key: BuiltinWidget) => BUILTIN_CELLS[key].cells;
export const smallestCells = (key: string): Cells => isBuiltinWidget(key) ? BUILTIN_CELLS[key].smallest : CARD_SMALLEST;
export const letterCells = (letter: string): Cells | null => {
  const w = Object.hasOwn(LETTER_COLUMNS, letter) ? LETTER_COLUMNS[letter] : undefined;
  return w ? { w, h: LEGACY_CARD_ROWS } : null;
};
export function cellsLetter({ w }: Cells) {
  return w <= 4 ? "S" : w <= 6 ? "M" : w <= 9 ? "L" : "XL";
}
export function suggestedCells(version: { suggested_w: number | null; suggested_h: number | null } | null, letter: string): Cells {
  const saved = cellsSchema.safeParse({ w: version?.suggested_w, h: version?.suggested_h });
  return saved.success ? saved.data : letterCells(letter) ?? { w: 6, h: LEGACY_CARD_ROWS };
}

export const widgetCellsSchema = z.record(z.string(), z.unknown()).transform(saved =>
  Object.fromEntries(Object.entries(saved).flatMap(([key, value]) => {
    const cells = cellsSchema.safeParse(value);
    return isWidgetKey(key) && cells.success ? [[key, cells.data] as const] : [];
  })));

export const widgetLabel = (key: BuiltinWidget) => BUILTIN_WIDGETS[key].split(",")[0];

export function homeLayout(row: { items: unknown; sizes?: unknown; cells?: unknown; version?: number } | null) {
  const items = row ? dashboardLayoutSchema.safeParse(row.items) : null;
  if (items && !items.success) return null;
  const shown = dashboardItems(items?.data ?? null);
  const cells = widgetCellsSchema.safeParse(row?.cells ?? {}).data ?? {};
  const sizes = z.record(z.string(), z.unknown()).safeParse(row?.sizes ?? {}).data ?? {};
  for (const [key, letter] of Object.entries(sizes)) {
    const width = typeof letter === "string" ? letterCells(letter)?.w : undefined;
    if (isBuiltinWidget(key) && shown.includes(key) && width && !cells[key]) cells[key] = { w: width, h: builtinCells(key).h };
  }
  return { items: shown, cells, version: row?.version ?? 0 };
}

export function widgetCells(key: string, cells: Partial<Record<string, Cells>>, fallback?: Cells): Cells {
  return cells[key] ?? (isBuiltinWidget(key) ? builtinCells(key) : fallback ?? { w: 6, h: LEGACY_CARD_ROWS });
}

export const phoneCells = ({ w, h }: Cells): Cells => ({ w: w >= PHONE_FULL_FROM ? PHONE_COLUMNS : PHONE_COLUMNS / 2, h });
