export const GRID_ROW = 56;
export const GRID_GAP = 12;
export const spanPixels = (cells: number, size: number) => cells * size + (cells - 1) * GRID_GAP;
export const cellPixels = (cells: number) => spanPixels(cells, GRID_ROW);
export const PREVIEW_COLUMN = { desktop: 88, phone: 80 } as const;
export type PreviewGrid = keyof typeof PREVIEW_COLUMN;
export const pixelCells = (pixels: number) => Math.max(1, Math.ceil((pixels + GRID_GAP) / (GRID_ROW + GRID_GAP)));
export type PackItem = { key: string; w: number; h: number };
export type Packed = PackItem & { x: number; y: number };
export function packHome(items: PackItem[], columns: number): Packed[] {
  const taken: boolean[][] = [];
  const free = (x: number, y: number, w: number, h: number) => {
    for (let row = y; row < y + h; row++) for (let column = x; column < x + w; column++) if (taken[row]?.[column]) return false;
    return true;
  };
  const placed = items.map(item => {
    const w = Math.max(1, Math.min(columns, Math.round(item.w))), h = Math.max(1, Math.round(item.h));
    let y = 0, x = 0;
    for (;; y++) {
      x = Array.from({ length: columns - w + 1 }, (_, column) => column).find(column => free(column, y, w, h)) ?? -1;
      if (x >= 0) break;
    }
    for (let row = y; row < y + h; row++) for (let column = x; column < x + w; column++) (taken[row] ??= [])[column] = true;
    return { ...item, w, h, x, y };
  });
  return placed.sort((a, b) => a.y - b.y || a.x - b.x);
}

export const HOME_COLUMNS = 12;
export const HOME_ROWS = 12;
const PHONE_COLUMNS = 4;
export type Cells = { w: number; h: number };
export const CARD_SMALLEST: Cells = { w: 3, h: 3 };
export const cellsLabel = ({ w, h }: Cells) => `${w}×${h}`;
export const phoneCells = ({ h }: Cells): Cells => ({ w: PHONE_COLUMNS, h });

export type Point = { x: number; y: number };
export type Box = { left: number; right: number; top: number; bottom: number };
export type DropSide = "on" | "before" | "after";
const contains = (box: Box, point: Point) => point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;
export function distanceToBox(box: Box, point: Point) {
  const dx = Math.max(box.left - point.x, 0, point.x - box.right), dy = Math.max(box.top - point.y, 0, point.y - box.bottom);
  return dy * 100_000 + dx;
}
export function dropSide(box: Box, point: Point): DropSide {
  if (contains(box, point)) return "on";
  return point.y > box.bottom || (point.x > box.right && point.y >= box.top) ? "after" : "before";
}
export function moveWidget(items: string[], active: string, over: string, side: DropSide) {
  const from = items.indexOf(active), to = items.indexOf(over);
  if (from < 0 || to < 0 || from === to) return items;
  const rest = items.filter(item => item !== active);
  const at = rest.indexOf(over);
  const index = side === "on" ? (from < to ? at + 1 : at) : side === "after" ? at + 1 : at;
  return [...rest.slice(0, index), active, ...rest.slice(index)];
}

export const PART_CHOICES = ["pin", "hide"] as const;
export type PartChoice = typeof PART_CHOICES[number];
export const CHART_TYPES = ["line", "area", "bar"] as const;
export type ChartType = typeof CHART_TYPES[number];
export const ACCENT_NAMES = ["green", "blue", "orange", "violet", "red", "grey"] as const;
export type Accent = typeof ACCENT_NAMES[number];
export const ACCENTS: Record<Accent, string> = {
  green: "var(--color-brand)", blue: "var(--color-chart-input)", orange: "var(--color-chart-output)",
  violet: "var(--color-ai)", red: "var(--color-danger)", grey: "var(--color-chart-out)",
};
export type WidgetCustom = { parts?: Partial<Record<string, PartChoice>>; chart?: ChartType; accent?: Accent };
export type HomeCustom = Partial<Record<string, WidgetCustom>>;
export const isChartType = (type: unknown): type is ChartType => CHART_TYPES.includes(type as ChartType);
function tidy({ parts, chart, accent }: WidgetCustom): WidgetCustom | undefined {
  const kept = parts && Object.keys(parts).length ? { parts } : {};
  const next = { ...kept, ...chart && { chart }, ...accent && { accent } };
  return Object.keys(next).length ? next : undefined;
}
function keepParts(custom: WidgetCustom | undefined, ids: readonly string[]): WidgetCustom | undefined {
  if (!custom) return undefined;
  const parts = Object.fromEntries(Object.entries(custom.parts ?? {}).filter(([id]) => ids.includes(id)));
  return tidy({ ...custom, parts });
}
export function choosePart(custom: WidgetCustom | undefined, id: string, choice: PartChoice | null): WidgetCustom | undefined {
  const parts = { ...custom?.parts };
  if (choice) parts[id] = choice;
  else delete parts[id];
  return tidy({ ...custom, parts });
}
export const chooseLook = (custom: WidgetCustom | undefined, look: Pick<WidgetCustom, "chart" | "accent">) => tidy({ ...custom, ...look });
export function homeCustom(custom: HomeCustom, keys: readonly string[], known: Partial<Record<string, readonly string[]>>): HomeCustom {
  return Object.fromEntries(keys.flatMap(key => {
    const ids = known[key], kept = ids ? keepParts(custom[key], ids) : custom[key];
    return kept ? [[key, kept] as const] : [];
  }));
}
