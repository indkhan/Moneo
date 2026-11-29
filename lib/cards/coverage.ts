import type { CardNode } from "./sandbox";

type DataList = { path: string; labels: string[] };

const MIN_LABEL_LENGTH = 3;
const MORE_LINE = /\+\s*\d+\s*more|\b\d+\s+(more|others)\b/i;
const NOT_A_NAME_KEY = /formatted|minor|(^|_)id$|Id$|date|At$|currency|color|colour/i;
const NOT_A_NAME_VALUE = /^\d{4}-\d{2}-\d{2}|^[\d\s.,:%+\-−€$£¥]+$/;

function nameKey(items: Record<string, unknown>[]) {
  let best: { key: string; distinct: number } | null = null;
  const keys = new Set(items.flatMap(item => Object.keys(item)));
  for (const key of keys) {
    if (NOT_A_NAME_KEY.test(key)) continue;
    const values = items.map(item => item[key]);
    if (!values.every(value => typeof value === "string" && value.trim().length >= MIN_LABEL_LENGTH && !NOT_A_NAME_VALUE.test(value.trim()))) continue;
    const distinct = new Set(values).size;
    if (distinct === items.length && (!best || distinct > best.distinct)) best = { key, distinct };
  }
  return best?.key ?? null;
}

export function dataLists(data: unknown, path = "", found: DataList[] = []): DataList[] {
  if (Array.isArray(data)) {
    const objects = data.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item));
    if (data.length >= 2 && objects.length === data.length) {
      const key = nameKey(objects);
      if (key) found.push({ path: path || "data", labels: objects.map(item => String(item[key]).trim()) });
    }
    objects.slice(0, 1).forEach(item => dataLists(item, `${path}[]`, found));
    return found;
  }
  if (data && typeof data === "object") for (const [key, value] of Object.entries(data)) dataLists(value, path ? `${path}.${key}` : key, found);
  return found;
}

const strings = (value: unknown): string[] => typeof value === "string" ? [value] : typeof value === "number" ? [String(value)]
  : Array.isArray(value) ? value.flatMap(strings) : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

const hiddenInline = (props: Record<string, unknown>) => {
  const style = props.style as Record<string, unknown> | undefined;
  return style?.display === "none" || style?.visibility === "hidden";
};

function visibleText(node: CardNode): string {
  if (typeof node === "string") return node;
  if (hiddenInline(node.props)) return "";
  if (node.type === "kit:Style") return "";
  if (node.type.startsWith("kit:")) {
    const { tabs, ...props } = node.props;
    const panels = Array.isArray(tabs) ? (tabs as { label: string; content: CardNode }[]).map(tab => `${tab.label}\n${visibleText(tab.content)}`) : [];
    return [...strings(props), ...panels, ...node.children.map(visibleText)].join("\n");
  }
  const inline = node.children.every(child => typeof child === "string");
  return node.children.map(visibleText).join(inline ? "" : "\n");
}

export type RowGap = { path: string; shown: number; total: number; saysMore: boolean };

export function rowGaps(data: unknown, tree: CardNode): RowGap[] {
  const text = visibleText(tree), saysMore = MORE_LINE.test(text);
  return dataLists(data).flatMap(list => {
    const shown = list.labels.filter(label => text.includes(label)).length;
    return shown < 2 || shown >= list.labels.length ? [] : [{ path: list.path, shown, total: list.labels.length, saysMore }];
  });
}

export const rowCoverage = (data: unknown, tree: CardNode) => rowGaps(data, tree).map(({ path, shown, total, saysMore }) =>
  `The card's code passes only ${shown} of ${total} ${path} to what it draws${saysMore ? ' and says "+N more"' : ", with nothing saying the rest are left out"}, so how many fit at each size is not known for the rest`);
