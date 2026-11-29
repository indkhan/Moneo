import { z } from "zod";
import { CARD_SMALLEST, DEFAULT_WIDGETS, HOME_COLUMNS, HOME_ROWS, type Cells } from "@/lib/home-cells";
import { ACCENT_NAMES, CHART_TYPES, PART_CHOICES, type HomeCustom, type WidgetCustom } from "@/lib/widget-custom";

export { CARD_SMALLEST, defaultHomeItems, HOME_COLUMNS, HOME_ROWS, phoneCells, type Cells } from "@/lib/home-cells";

export const BUILTIN_WIDGETS = { overview: "Net worth", insights: "Weekly briefing", upcoming: "Coming up", spending: "Cash flow over six months, with where money came from and went",
  budgets: "Budgets", accounts: "Accounts", agents: "Agent team", history: "History of recent changes", recent: "Recent transactions", planning: "Available funds by account", goals: "Goals" };
const CARD_KEY = /^card:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const isWidgetKey = (key: string) => Object.hasOwn(BUILTIN_WIDGETS, key) || CARD_KEY.test(key);
export const dashboardLayoutSchema = z.array(z.string()).max(50)
  .transform(items => items.filter(key => !/^artifact:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)))
  .pipe(z.array(z.string().refine(isWidgetKey)).refine(items => new Set(items).size === items.length, "Widgets must be unique"));

export const cardWidgetKey = (id: string) => `card:${id.toLowerCase()}`;
export const cardIdFromKey = (key: string) => CARD_KEY.exec(key)?.[1] ?? null;

export function dashboardItems(saved: string[] | null) {
  return [...new Set(saved ?? DEFAULT_WIDGETS)].filter(isWidgetKey);
}

export function setWidget(items: string[], key: string, on: boolean) {
  if (!on) return items.filter(item => item !== key);
  if (items.includes(key)) return items;
  const at = items.indexOf("overview") + 1;
  return [...items.slice(0, at), key, ...items.slice(at)];
}

export const cellsSchema = z.object({ w: z.number().int().min(1).max(HOME_COLUMNS), h: z.number().int().min(1).max(HOME_ROWS) });

type BuiltinWidget = keyof typeof BUILTIN_WIDGETS;
export const isBuiltinWidget = (key: string): key is BuiltinWidget => Object.hasOwn(BUILTIN_WIDGETS, key);
const BUILTIN_CELLS: Record<BuiltinWidget, { cells: Cells; smallest: Cells }> = {
  overview: { cells: { w: 8, h: 7 }, smallest: { w: 6, h: 3 } },
  insights: { cells: { w: 8, h: 6 }, smallest: { w: 6, h: 3 } },
  upcoming: { cells: { w: 4, h: 7 }, smallest: { w: 3, h: 3 } },
  spending: { cells: { w: 8, h: 6 }, smallest: { w: 6, h: 5 } },
  budgets: { cells: { w: 4, h: 6 }, smallest: { w: 3, h: 3 } },
  accounts: { cells: { w: 4, h: 6 }, smallest: { w: 3, h: 3 } },
  agents: { cells: { w: 12, h: 4 }, smallest: { w: 4, h: 3 } },
  history: { cells: { w: 12, h: 4 }, smallest: { w: 4, h: 3 } },
  recent: { cells: { w: 6, h: 5 }, smallest: { w: 4, h: 3 } },
  planning: { cells: { w: 4, h: 5 }, smallest: { w: 3, h: 3 } },
  goals: { cells: { w: 4, h: 4 }, smallest: { w: 3, h: 3 } },
};
export const LEGACY_CARD_ROWS = 5;

export const builtinCells = (key: BuiltinWidget) => BUILTIN_CELLS[key].cells;
export const smallestCells = (key: string): Cells => isBuiltinWidget(key) ? BUILTIN_CELLS[key].smallest : CARD_SMALLEST;
export function suggestedCells(version: { suggested_w: number | null; suggested_h: number | null } | null): Cells {
  const saved = cellsSchema.safeParse({ w: version?.suggested_w, h: version?.suggested_h });
  return saved.success ? saved.data : { w: 6, h: LEGACY_CARD_ROWS };
}

export const widgetCellsSchema = z.record(z.string(), z.unknown()).transform(saved =>
  Object.fromEntries(Object.entries(saved).flatMap(([key, value]) => {
    const cells = cellsSchema.safeParse(value);
    return isWidgetKey(key) && cells.success ? [[key, cells.data] as const] : [];
  })));

const PART_ID = /^[A-Za-z][\w-]{0,60}$/;
const widgetCustomSchema = z.object({
  parts: z.record(z.string().regex(PART_ID), z.enum(PART_CHOICES)).refine(parts => Object.keys(parts).length <= 50).optional(),
  chart: z.enum(CHART_TYPES).optional(),
  accent: z.enum(ACCENT_NAMES).optional(),
}).strict();
export const homeCustomSchema = z.record(z.string(), z.unknown()).transform((saved): HomeCustom =>
  Object.fromEntries(Object.entries(saved).flatMap(([key, value]) => {
    const custom = widgetCustomSchema.safeParse(value);
    return cardIdFromKey(key) && custom.success ? [[key, custom.data satisfies WidgetCustom] as const] : [];
  })));

export const widgetLabel = (key: BuiltinWidget) => BUILTIN_WIDGETS[key].split(",")[0];

export function homeLayout(row: { items: unknown; cells?: unknown; custom?: unknown; version?: number } | null) {
  const items = row ? dashboardLayoutSchema.safeParse(row.items) : null;
  if (items && !items.success) return null;
  const shown = dashboardItems(items?.data ?? null);
  const cells = widgetCellsSchema.safeParse(row?.cells ?? {}).data ?? {};
  const custom = homeCustomSchema.safeParse(row?.custom ?? {}).data ?? {};
  return { items: shown, cells, custom, version: row?.version ?? 0 };
}

export function widgetCells(key: string, cells: Partial<Record<string, Cells>>, fallback?: Cells): Cells {
  return cells[key] ?? (isBuiltinWidget(key) ? builtinCells(key) : fallback ?? { w: 6, h: LEGACY_CARD_ROWS });
}
