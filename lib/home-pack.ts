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
