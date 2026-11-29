"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CardNode } from "@/lib/cards/sandbox";
import { cardParts, type CardPart } from "@/lib/cards/parts";
import { COLUMN_GAP, fit, fitColumns, growHint, listHeight, minRows, PART_GAP, smallestHeight, withChoices, type PartSizing, type Placed } from "@/lib/cards/fit";
import type { WidgetCustom } from "@/lib/widget-custom";
import { kitSizing, listSizing } from "@/lib/cards/kit-size";
import { HOME_ROWS } from "@/lib/home-cells";
import { GRID_GAP, GRID_ROW } from "@/lib/home-pack";
import { useWidgetSlot, type WidgetFit } from "@/components/widget-frame";

type Budget = { rows: (node: object) => number | undefined; index: (node: object) => number | undefined; chartHeight?: number; open?: () => void };
const FitBudget = createContext<Budget>({ rows: () => undefined, index: () => undefined });
export const useFitBudget = () => useContext(FitBudget);

type Sized = { sizing: PartSizing; lists: number[]; chrome?: number };
type Measured = { tree: CardNode; widths: string; fonts: boolean; sizes: Map<string, Sized> };

function listNodes(nodes: CardNode[], found: object[] = []) {
  for (const node of nodes) {
    if (typeof node === "string") continue;
    if (node.type === "kit:List") found.push(node);
    listNodes(node.children, found);
  }
  return found;
}

const growOf = (part: CardPart) => part.grow ? { grow: { min: part.min ?? 0, max: part.max ?? Infinity } } : {};
const head = (part: CardPart) => ({ id: part.id, priority: part.priority, side: part.side });

function measure(layer: HTMLElement, parts: CardPart[], lists: Map<string, object[]>) {
  const sizes = new Map<string, Sized>();
  for (const element of layer.querySelectorAll<HTMLElement>("[data-fit-part]")) {
    const part = parts.find(item => item.id === element.dataset.fitPart), nodes = part ? lists.get(part.id) ?? [] : [];
    if (!part) continue;
    const shown = [...element.querySelectorAll<HTMLElement>("[data-fit-list]")].filter(list => list.closest("[data-fit-part]") === element && list.getClientRects().length > 0)
      .map(list => Number(list.dataset.fitList)).filter(index => nodes[index]);
    const sized = shown.map(index => { const { rows, mode } = (nodes[index] as { props: { rows: { sub?: string; share?: number }[]; mode?: string } }).props; return listSizing(rows, mode); });
    const base = element.getBoundingClientRect().height - sized.reduce((sum, list) => sum + list.rows * list.rowHeight, 0);
    sizes.set(part.id, { sizing: { ...head(part), base: Math.max(0, Math.ceil(base)), lists: sized, ...growOf(part) }, lists: shown });
  }
  return sizes;
}

const STEP = GRID_ROW + GRID_GAP;

function partsFit(sizings: PartSizing[], box: { width: number; height: number }, rows: number): WidgetFit {
  const smallest = smallestHeight(sizings, box.width, cells => box.height + (cells - rows) * STEP, HOME_ROWS);
  const more = growHint(sizings, box.width, box.height, STEP);
  const hint = more.parts.length ? `One row taller shows ${more.parts.join(", ")}` : more.rows ? `One row taller shows ${more.rows} more ${more.rows === 1 ? "row" : "rows"}` : undefined;
  return { smallest, hint };
}

export function FitBox({ tree, render, full, onOpen, choices }: { tree: CardNode; render: (node: CardNode, key: number) => ReactNode; full?: boolean; onOpen?: () => void; choices?: WidgetCustom["parts"] }) {
  const { parts, loose, legacy } = useMemo(() => cardParts(tree), [tree]);
  const lists = useMemo(() => new Map(parts.map(part => [part.id, listNodes(part.children)])), [parts]);
  const computed = useMemo(() => new Map(parts.flatMap(part => {
    const sizing = legacy ? null : kitSizing(part);
    if (!sizing) return [];
    const { chrome, ...rest } = sizing;
    return [[part.id, { sizing: { ...head(part), ...rest }, lists: rest.lists ? [0] : [], chrome }]] as const;
  })), [parts, legacy]);
  const root = useRef<HTMLDivElement>(null), layer = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [fonts, setFonts] = useState(false);
  const [measured, setMeasured] = useState<Measured | null>(null);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const read = () => setBox(current => current.width === element.clientWidth && current.height === element.clientHeight ? current : { width: element.clientWidth, height: element.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let live = true;
    void document.fonts.ready.then(() => { if (live) setFonts(true); });
    return () => { live = false; };
  }, []);

  const { wide, widths } = fitColumns(box.width, parts.filter(part => choices?.[part.id] !== "hide"));
  const shape = widths.join(" ");
  const pending = parts.filter(part => !computed.has(part.id));
  const measuring = box.width > 0 && pending.length > 0 && !(measured?.tree === tree && measured.widths === shape && measured.fonts === fonts);
  useLayoutEffect(() => {
    if (measuring && layer.current) setMeasured({ tree, widths: shape, fonts, sizes: measure(layer.current, parts, lists) });
  }, [measuring, tree, shape, fonts, parts, lists]);

  const height = full ? Infinity : box.height;
  const sized = parts.map(part => computed.get(part.id) ?? measured?.sizes.get(part.id));
  const ready = box.width > 0 && sized.every(Boolean);
  const byId = new Map(sized.flatMap(item => item ? [[item.sizing.id, item]] : []));
  const sizings = legacy ? sized.flatMap(item => {
    if (!item) return [];
    const least = (item.sizing.lists ?? []).reduce((sum, list) => sum + listHeight(list, minRows(list)), 0);
    return [{ ...item.sizing, base: Math.min(item.sizing.base, Math.max(0, height - least)) }];
  }) : withChoices(sized.flatMap(item => item ? [item.sizing] : []), choices);
  const fitted = ready ? fit(sizings, box.width, height) : null;
  const slot = useWidgetSlot();
  const fitting = slot && !full && !legacy && ready ? partsFit(sizings, box, slot.cells.h) : null;
  const report = slot?.report, smallest = fitting?.smallest, hint = fitting?.hint;
  useEffect(() => { if (report && smallest !== undefined) report({ smallest, hint }); }, [smallest, hint, report]);
  const children = new Map(parts.map(part => [part.id, part.children]));

  const budget = (placed: Placed): Budget => {
    const item = byId.get(placed.id), nodes = lists.get(placed.id) ?? [];
    return {
      rows: node => { const at = item?.lists.indexOf(nodes.indexOf(node)) ?? -1; return at >= 0 ? placed.rows[at] : undefined; },
      index: () => undefined, open: onOpen,
      chartHeight: item?.chrome === undefined ? undefined : placed.height - item.chrome,
    };
  };
  const measureBudget = (part: CardPart): Budget => {
    const nodes = lists.get(part.id) ?? [];
    return { rows: () => undefined, index: node => { const at = nodes.indexOf(node); return at >= 0 ? at : undefined; } };
  };
  const draw = (part: string) => (children.get(part) ?? []).map((child, index) => render(child, index));
  const nothing = fitted && !fitted.columns.some(column => column.length);

  return <div ref={root} className={`relative ${full ? "" : "h-full"}`} data-fit-hidden={fitted?.hidden.join(" ") || undefined}>
    {loose.map((node, index) => render(node, index))}
    {measuring && <div ref={layer} aria-hidden="true" inert className="pointer-events-none invisible absolute top-0 left-0" style={{ width: box.width }}>
      {pending.map(part => <div key={part.id} data-fit-part={part.id} className="flow-root" style={{ width: widths[wide && part.side ? 1 : 0] }}>
        <FitBudget.Provider value={measureBudget(part)}>{draw(part.id)}</FitBudget.Provider>
      </div>)}
    </div>}
    {nothing ? onOpen && <button type="button" onClick={onOpen} className="text-sm text-muted-foreground hover:text-foreground hover:underline">Open</button>
      : fitted ? <div className={`grid items-start ${full ? "" : "h-full"}`} style={{ gridTemplateColumns: widths.map(width => `${width}px`).join(" "), columnGap: COLUMN_GAP }}>
      {fitted.columns.map((column, index) => <div key={index} className="flex min-w-0 flex-col" style={{ gap: PART_GAP }}>
        {column.map(placed => <div key={placed.id} data-part={placed.id} className="flow-root min-w-0 overflow-clip" style={{ height: placed.height }}>
          <FitBudget.Provider value={budget(placed)}>{draw(placed.id)}</FitBudget.Provider>
        </div>)}
      </div>)}
    </div> : legacy ? <div className="h-full">{draw(parts[0]?.id ?? "")}</div>
      : <div className="flex flex-col" style={{ gap: PART_GAP }}>{parts.map(part => <div key={part.id} className="flow-root min-w-0">{draw(part.id)}</div>)}</div>}
  </div>;
}
