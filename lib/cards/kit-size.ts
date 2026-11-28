import { canFold, type FoldRow, type ListSizing, type PartSizing } from "./fit";
import type { CardNode } from "./sandbox";
import type { CardPart } from "./parts";

export const LIST_ROW = 32, LIST_SUB_ROW = 42, LIST_BAR = 6, EMPTY_NOTE = 20;
const STAT_LABEL = 17, STAT_FIGURE = 52, STAT_NOTE = 22;
const PROGRESS_LABEL = 26, PROGRESS_BAR = 8;
export const CHART_AXIS = 25;
const CHART_HEIGHT = { line: 140, area: 140, bar: 140, sparkline: 40 } as const;
const GROW_CHART_MIN = 64;

type ListRow = FoldRow & { sub?: string };
export const listRowHeight = (rows: ListRow[]) => (rows.some(row => row.sub) ? LIST_SUB_ROW : LIST_ROW) + (rows.some(row => row.share !== undefined) ? LIST_BAR : 0);
export const listSizing = (rows: ListRow[], mode?: string): ListSizing => ({ rows: rows.length, rowHeight: listRowHeight(rows), folds: mode === "breakdown" && canFold(rows) });

type Kit = Exclude<CardNode, string>;
type Sizing = Omit<PartSizing, "id" | "priority" | "side"> & { chrome?: number };

const only = (part: CardPart) => {
  const nodes = part.children.filter(child => typeof child !== "string" || child.trim());
  const [node] = nodes;
  return nodes.length === 1 && typeof node !== "string" && node ? node : null;
};

function chartSizing(node: Kit, part: CardPart): Sizing | null {
  const { type, labels, series, axis, height } = node.props as { type: string; labels: string[]; series: { to?: unknown }[]; axis?: boolean; height?: number };
  if (!Object.hasOwn(CHART_HEIGHT, type) || series.some(item => item.to)) return null;
  const chrome = axis !== false && type !== "sparkline" && labels.length > 1 ? CHART_AXIS : 0;
  if (part.grow) return { base: 0, chrome, grow: { min: part.min ?? chrome + GROW_CHART_MIN, max: part.max ?? Infinity } };
  return { base: chrome + (height ?? CHART_HEIGHT[type as keyof typeof CHART_HEIGHT]) };
}

export function kitSizing(part: CardPart): Sizing | null {
  const node = only(part);
  if (!node) return null;
  const grow = part.grow ? { grow: { min: part.min ?? 0, max: part.max ?? Infinity } } : {};
  const props = node.props as Record<string, unknown>;
  switch (node.type) {
    case "kit:List": {
      const rows = props.rows as ListRow[];
      return { base: rows.length ? 0 : EMPTY_NOTE, lists: [listSizing(rows, props.mode as string | undefined)], ...grow };
    }
    case "kit:Stat": return { base: (props.label ? STAT_LABEL : 0) + STAT_FIGURE + (props.note || props.change ? STAT_NOTE : 0), ...grow };
    case "kit:Progress": return { base: (props.label || props.text ? PROGRESS_LABEL : 0) + PROGRESS_BAR, ...grow };
    case "kit:Chart": return chartSizing(node, part);
    default: return null;
  }
}
