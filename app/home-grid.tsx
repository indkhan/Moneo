"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type SyntheticEvent } from "react";
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useSensor, useSensors,
  type Announcements, type CollisionDetection, type DragEndEvent, type DragMoveEvent, type DragStartEvent, type UniqueIdentifier } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable } from "@dnd-kit/sortable";
import { GripHorizontal, MoreHorizontal, Plus, X } from "lucide-react";
import { WidgetSlotContext, type WidgetFit, type WidgetSlot } from "@/components/widget-frame";
import { defaultHomeItems, HOME_COLUMNS, HOME_ROWS, phoneCells, type Cells } from "@/lib/home-cells";
import { distanceToBox, dropSide, moveWidget, type Point } from "@/lib/home-grid-drop";
import { GRID_GAP, GRID_ROW, packHome, type Packed } from "@/lib/home-pack";
import { useTimeout } from "@/lib/use-timeout";
import { homeCustom, type HomeCustom, type WidgetCustom } from "@/lib/widget-custom";
import { saveHomeLayout, setWidgetCells } from "./dashboard-actions";
import { SectionFallback } from "./section-fallback";

type Layout = { items: string[]; cells: Record<string, Cells>; custom: HomeCustom };
type Drag = { id: string; from: string[]; clone: HTMLElement; width: number; height: number; touch: boolean };
type Notice = { text: string; action?: { label: string; run: () => void } };
type Saved = { version: number } | { error: string };
export type HomeGridProps = Layout & { version: number; editable: boolean; widgets: Record<string, ReactNode>; labels: Record<string, string>;
  defaults: Record<string, Cells>; smallest: Record<string, Cells>; resetLayout?: boolean };

const CARD_KEY = "card:";
const FALLBACK: Cells = { w: 6, h: 5 };
const stay = () => null;
const autoScroll = { threshold: { x: 0, y: 0.12 }, acceleration: 10 };
const dragsWidget = (target: EventTarget) => target instanceof Element && !!target.closest("h2, h3") && !target.closest("a, button, input, select, textarea, summary");
const same = (a: Cells, b: Cells) => a.w === b.w && a.h === b.h;
const sized = ({ w, h }: Cells) => `${w}×${h}`;
const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));

export function HomeGrid({ version, editable, items, cells, custom, widgets, labels, defaults, smallest, resetLayout }: HomeGridProps) {
  const [layout, setLayout] = useState<Layout>({ items, cells, custom });
  const currentLayout = useRef(layout);
  useLayoutEffect(() => { currentLayout.current = layout; }, [layout]);
  const saved = useRef(version);
  const queue = useRef(Promise.resolve());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [resizing, setResizing] = useState<{ key: string; cells: Cells } | null>(null);
  const [fits, setFits] = useState<Record<string, WidgetFit>>({});
  const [empty, setEmpty] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [adding, setAdding] = useState<string[]>([]);
  const [menu, setMenu] = useState<"add" | "more" | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [said, setSaid] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const rects = useRef(new Map<string, { x: number; y: number }>());
  const skip = useRef<string | null>(null);
  const pointer = useRef<Point | null>(null);
  const known = useRef<Record<string, string[]>>({});
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  const least = (key: string): Cells => {
    const declared = smallest[key] ?? { w: 1, h: 1 };
    return { w: Math.min(HOME_COLUMNS, declared.w), h: Math.min(clamp(fits[key]?.smallest ?? 1, declared.h, Math.max(declared.h, HOME_ROWS * 2)), tallest(key)) };
  };
  const tallest = (key: string) => fits[key]?.tallest ?? HOME_ROWS * 2;
  const savedCells = (key: string, from: Layout = layout) => from.cells[key] ?? defaults[key] ?? FALLBACK;
  const fitCells = (key: string, wanted: Cells): Cells => {
    const floor = least(key);
    return { w: clamp(wanted.w, floor.w, HOME_COLUMNS), h: clamp(wanted.h, floor.h, tallest(key)) };
  };
  const shownCells = (key: string) => fitCells(key, resizing?.key === key ? resizing.cells : savedCells(key));
  const shown = layout.items.filter(key => Object.hasOwn(widgets, key) || adding.includes(key));
  const placed = packHome(shown.filter(key => !empty.includes(key)).map(key => ({ key, ...shownCells(key) })), HOME_COLUMNS);
  const blank = shown.filter(key => empty.includes(key)).map(key => ({ key, x: 0, y: 0, ...shownCells(key) }));
  const order = placed.map(card => card.key);

  function measure() {
    const origin = grid.current?.getBoundingClientRect();
    if (!origin || !grid.current) return [];
    return [...grid.current.querySelectorAll<HTMLElement>(":scope > [data-widget]")].map(node => {
      node.getAnimations().forEach(animation => animation.cancel());
      const rect = node.getBoundingClientRect();
      return [node, { x: rect.left - origin.left, y: rect.top - origin.top }] as const;
    });
  }
  const placement = placed.map(card => `${card.key}:${card.x},${card.y},${card.w},${card.h}`).join(" ");
  const animate = useEffectEvent(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const [node, at] of measure()) {
      const key = node.dataset.widget ?? "", from = rects.current.get(key);
      if (from && !still && key !== drag?.id && key !== resizing?.key && (from.x !== at.x || from.y !== at.y)) node.animate([{ transform: `translate(${from.x - at.x}px, ${from.y - at.y}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
      rects.current.set(key, at);
    }
  });
  useLayoutEffect(() => animate(), [placement]);
  const remember = () => { for (const [node, at] of measure()) rects.current.set(node.dataset.widget ?? "", at); };

  useTimeout(() => setNotice(null), notice && !notice.action ? 6000 : null, notice);
  useEffect(() => {
    if (!selected) return;
    const away = (event: PointerEvent) => { if (!(event.target as Element).closest(`[data-widget="${CSS.escape(selected)}"]`)) setSelected(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [selected]);

  function save(run: () => Promise<Saved>) {
    queue.current = queue.current.then(async () => {
      const result = await run().catch(() => ({ error: "Home could not be saved" }));
      if ("error" in result) return setNotice({ text: `${result.error}; reload to see the latest.`, action: { label: "Reload", run: () => location.reload() } });
      saved.current = result.version;
    });
  }
  const published = Object.keys(defaults).filter(key => key.startsWith(CARD_KEY));
  const kept = (next: Layout) => [...new Set([...next.items, ...published])];
  const explicit = (next: Layout) => Object.fromEntries(kept(next).map(key => [key, savedCells(key, next)]));
  const persist = (next: Layout, added = false) => save(() => saveHomeLayout(saved.current, next.items, explicit(next), homeCustom(next.custom, kept(next), known.current), added));
  function change(next: Layout, added = false) { remember(); setLayout(next); persist(next, added); }
  const undoable = (text: string, revert: (current: Layout) => Layout, added = false) => setNotice({ text, action: { label: "Undo", run: () => {
    setNotice(null);
    const next = revert(currentLayout.current);
    setAdding(current => [...new Set([...current, ...next.items.filter(key => !Object.hasOwn(widgets, key))])]);
    change(next, added);
  } } });
  const putBack = (key: string, before: Layout) => (current: Layout): Layout => {
    const items = current.items.filter(item => item !== key);
    items.splice(Math.min(Math.max(0, before.items.indexOf(key)), items.length), 0, key);
    return { ...current, items };
  };

  function dragStart({ active, activatorEvent }: DragStartEvent) {
    const id = String(active.id), node = grid.current?.querySelector<HTMLElement>(`:scope > [data-widget="${CSS.escape(id)}"]`);
    if (!node) return;
    remember();
    const clone = node.cloneNode(true) as HTMLElement;
    clone.removeAttribute("data-widget");
    clone.removeAttribute("style");
    clone.querySelectorAll("[id]").forEach(element => element.removeAttribute("id"));
    const canvases = clone.querySelectorAll("canvas");
    node.querySelectorAll("canvas").forEach((canvas, index) => canvases[index]?.getContext("2d")?.drawImage(canvas, 0, 0));
    clone.inert = true;
    const touch = typeof TouchEvent !== "undefined" && activatorEvent instanceof TouchEvent;
    if (touch) navigator.vibrate?.(10);
    setSelected(null);
    const from = [...order, ...layout.items.filter(key => !order.includes(key))];
    setLayout(current => ({ ...current, items: from }));
    setDrag({ id, from: layout.items, clone, width: node.offsetWidth, height: node.offsetHeight, touch });
  }
  const nearestWidget: CollisionDetection = args => {
    pointer.current = args.pointerCoordinates;
    const within = pointerWithin(args);
    if (within.length || !args.pointerCoordinates) return within;
    const at = args.pointerCoordinates;
    return args.droppableContainers.flatMap(container => {
      const rect = args.droppableRects.get(container.id);
      return rect?.width ? [{ id: container.id, data: { droppableContainer: container, value: distanceToBox(rect, at) } }] : [];
    }).sort((a, b) => a.data.value - b.data.value).slice(0, 1);
  };
  function dragMove({ active, over }: DragMoveEvent) {
    const at = pointer.current;
    if (!over || !at || over.id === active.id) { skip.current = null; return; }
    const side = dropSide(over.rect, at);
    const target = `${over.id}:${side}`;
    if (target === skip.current) return;
    skip.current = target;
    remember();
    setLayout(current => ({ ...current, items: moveWidget(current.items, String(active.id), String(over.id), side) }));
  }
  function dragEnd(event: DragEndEvent | null) {
    if (!drag) return;
    skip.current = null;
    setDrag(null);
    const before = { ...layout, items: drag.from };
    if (!event) return setLayout(before);
    if (layout.items.join() !== drag.from.join()) {
      persist(layout);
      undoable(`${labels[drag.id] ?? "Widget"} moved`, putBack(drag.id, before));
    } else if (drag.touch) setSelected(drag.id);
  }

  function resize(key: string, next: Cells) {
    const before = layout, was = savedCells(key);
    if (same(was, next)) return;
    remember();
    setLayout({ ...layout, cells: { ...layout.cells, [key]: next } });
    save(() => setWidgetCells(saved.current, key, next));
    setNotice({ text: `${labels[key] ?? "Widget"} is now ${sized(next)}`, action: { label: "Undo", run: () => {
      setNotice(null);
      remember();
      setLayout(current => ({ ...current, cells: { ...current.cells, [key]: before.cells[key] ?? was } }));
      save(() => setWidgetCells(saved.current, key, was));
    } } });
  }
  function startResize(key: string, event: ReactPointerEvent<HTMLElement>) {
    const handle = event.currentTarget, node = handle.closest<HTMLElement>("[data-widget]"), area = grid.current;
    if (!node || !area || event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const column = (area.clientWidth - GRID_GAP * (HOME_COLUMNS - 1)) / HOME_COLUMNS;
    const startX = event.clientX, startY = event.clientY, width = node.offsetWidth, height = node.offsetHeight, from = shownCells(key);
    let cells = from;
    setResizing({ key, cells });
    const move = (moved: PointerEvent) => {
      const floor = least(key);
      const next = { w: clamp(Math.round((width + moved.clientX - startX + GRID_GAP) / (column + GRID_GAP)), floor.w, HOME_COLUMNS),
        h: clamp(Math.round((height + moved.clientY - startY + GRID_GAP) / (GRID_ROW + GRID_GAP)), floor.h, Math.min(tallest(key), Math.max(floor.h, HOME_ROWS))) };
      if (same(next, cells)) return;
      cells = next;
      remember();
      setResizing({ key, cells });
    };
    const end = (event: PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      setResizing(null);
      if (event.type !== "pointercancel" && !same(cells, from)) resize(key, cells);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end, { once: true });
    handle.addEventListener("pointercancel", end, { once: true });
  }
  function resizeKey(key: string, event: KeyboardEvent) {
    const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key];
    if (!step) return;
    event.preventDefault();
    const now = shownCells(key), floor = least(key);
    const next = { w: clamp(now.w + step[0], floor.w, HOME_COLUMNS), h: clamp(now.h + step[1], floor.h, Math.min(tallest(key), Math.max(floor.h, HOME_ROWS))) };
    if (same(next, now)) return setSaid(`${labels[key] ?? "Widget"} is already ${step[0] < 0 || step[1] < 0 ? "at its smallest" : "at its largest"} size, ${sized(now)}.`);
    resize(key, next);
    setSaid(`${labels[key] ?? "Widget"} is now ${sized(next)}.`);
  }
  function moveKey(key: string, event: KeyboardEvent) {
    const by = ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 } as Record<string, number>)[event.key];
    if (!by) return;
    event.preventDefault();
    const from = order.indexOf(key), to = from + by;
    if (from < 0 || to < 0 || to >= order.length) return;
    const before = layout;
    change({ ...layout, items: [...arrayMove(order, from, to), ...layout.items.filter(item => !order.includes(item))] });
    undoable(`${labels[key] ?? "Widget"} moved`, putBack(key, before));
    setSaid(`${labels[key] ?? "Widget"} moved to position ${to + 1} of ${order.length}.`);
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`:scope > [data-widget="${CSS.escape(key)}"] [data-grip]`)?.focus());
  }

  function hide(key: string) {
    const before = layout;
    setSelected(null);
    const cells = { ...layout.cells }, custom = { ...layout.custom };
    if (!key.startsWith(CARD_KEY)) {
      delete cells[key];
      delete custom[key];
    }
    change({ items: layout.items.filter(item => item !== key), cells, custom });
    undoable(`${labels[key] ?? "Widget"} hidden`, current => ({ ...putBack(key, before)(current), cells: { ...current.cells, [key]: savedCells(key, before) }, custom: { ...current.custom, [key]: before.custom[key] } }), true);
  }
  function add(key: string) {
    setMenu(null);
    setAdding(current => [...current, key]);
    change({ ...layout, items: [...layout.items, key] }, true);
    undoable(`${labels[key] ?? "Widget"} added`, current => ({ ...current, items: current.items.filter(item => item !== key) }));
  }
  function reset() {
    setMenu(null);
    const before = currentLayout.current;
    const builtins = defaultHomeItems(), at = builtins.indexOf("overview") + 1;
    const cards = [...new Set([...before.items.filter(key => key.startsWith(CARD_KEY)), ...published])];
    const next = { items: [...builtins.slice(0, at), ...cards, ...builtins.slice(at)], cells: { ...defaults }, custom: {} };
    setAdding(current => [...new Set([...current, ...next.items.filter(key => !Object.hasOwn(widgets, key))])]);
    change(next, true);
    undoable("Home layout reset", () => before, true);
  }
  function customize(key: string, next: WidgetCustom | undefined, text: string) {
    const before = currentLayout.current, custom = { ...before.custom };
    if (next) custom[key] = next;
    else delete custom[key];
    change({ ...before, custom });
    undoable(text, current => ({ ...current, custom: { ...current.custom, [key]: before.custom[key] } }));
  }
  const knowParts = useCallback((key: string, ids: string[]) => { known.current[key] = ids; }, []);
  useTimeout(() => {
    if (editable) reset();
    history.replaceState(history.state, "", "/");
  }, resetLayout ? 0 : null, resetLayout);

  const report = useCallback((key: string, fit: WidgetFit) =>
    setFits(current => current[key]?.smallest === fit.smallest && current[key]?.tallest === fit.tallest && current[key]?.hint === fit.hint ? current : { ...current, [key]: fit }), []);
  const reportEmpty = useCallback((key: string, nothing: boolean) =>
    setEmpty(current => current.includes(key) === nothing ? current : nothing ? [...current, key] : current.filter(item => item !== key)), []);

  const hidden = Object.keys(defaults).filter(key => !layout.items.includes(key));
  const name = (id: UniqueIdentifier) => labels[String(id)] ?? "Widget";
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${name(active.id)}.`,
    onDragOver: ({ active, over }) => over ? `${name(active.id)} is at position ${order.indexOf(String(active.id)) + 1} of ${order.length}.` : undefined,
    onDragEnd: ({ active }) => `${name(active.id)} dropped at position ${order.indexOf(String(active.id)) + 1}.`,
    onDragCancel: ({ active }) => `Moving ${name(active.id)} was cancelled.`,
  };
  const toolbar = "flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground lg:min-h-9";

  return <DndContext id="home-grid" sensors={sensors} autoScroll={autoScroll} collisionDetection={nearestWidget} onDragStart={dragStart} onDragMove={dragMove} onDragEnd={dragEnd} onDragCancel={() => dragEnd(null)}
    accessibility={{ announcements, screenReaderInstructions: { draggable: "Use the arrow keys to move this widget one place at a time." } }}>
    {editable && <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      {customizing && <p className="mr-auto text-sm text-muted-foreground">Drag a widget by its title, resize it from its corner, or focus a handle and use the arrow keys. On a phone, hold a widget to drag it.</p>}
      {hidden.length > 0 && <div className="relative">
        <button type="button" aria-expanded={menu === "add"} onClick={() => setMenu(open => open === "add" ? null : "add")} className={`${toolbar} border border-input`}>
          <Plus className="size-4" aria-hidden="true" />Add widget</button>
        {menu === "add" && <ul aria-label="Hidden widgets" className="absolute top-full right-0 z-20 mt-2 w-max min-w-56 overflow-hidden rounded-xl border border-border bg-card py-1 shadow-lg">
          {hidden.map(key => <li key={key}><button type="button" onClick={() => add(key)} className="block w-full px-4 py-2.5 text-left text-sm hover:bg-muted">{labels[key]}</button></li>)}
        </ul>}
      </div>}
      <button type="button" aria-pressed={customizing} onClick={() => { setCustomizing(on => !on); setMenu(null); }} className={toolbar}>{customizing ? "Done" : "Customize"}</button>
      <div className="relative">
        <button type="button" aria-label="Home options" aria-haspopup="menu" aria-expanded={menu === "more"} onClick={() => setMenu(open => open === "more" ? null : "more")} className={toolbar}>
          <MoreHorizontal className="size-4" aria-hidden="true" /></button>
        {menu === "more" && <div role="menu" aria-label="Home options" className="absolute top-full right-0 z-20 mt-2 w-max min-w-48 rounded-xl border border-border bg-card p-1 shadow-lg">
          <button role="menuitem" type="button" onClick={reset} className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted">Reset Home layout</button>
        </div>}
      </div>
    </div>}
    <SortableContext items={order} strategy={stay}>
      <div ref={grid} className="grid auto-rows-[56px] grid-cols-4 gap-3 lg:grid-cols-12">
        {[...placed, ...blank].map(card => <Widget key={card.key} blank={empty.includes(card.key)} onEmpty={reportEmpty} id={card.key} label={labels[card.key] ?? "Widget"} placed={card} saved={savedCells(card.key)} defaults={fitCells(card.key, defaults[card.key] ?? FALLBACK)} least={least(card.key)}
          hint={fits[card.key]?.hint} lifted={drag?.id === card.key} selected={selected === card.key || customizing} resizing={resizing?.key === card.key} report={report}
          custom={layout.custom[card.key]} onCustomize={(next, text) => customize(card.key, next, text)} knowParts={knowParts}
          onHide={() => hide(card.key)} onReset={() => resize(card.key, defaults[card.key] ?? FALLBACK)} onMoveKey={event => moveKey(card.key, event)}
          onResizeStart={event => startResize(card.key, event)} onResizeKey={event => resizeKey(card.key, event)}>
          {widgets[card.key] ?? <SectionFallback title={labels[card.key] ?? "Widget"} />}
        </Widget>)}
      </div>
    </SortableContext>
    <DragOverlay className="pointer-events-none" dropAnimation={{ duration: 200, easing: "cubic-bezier(.2,.8,.2,1)" }}>
      {drag && <div ref={node => { if (node && !node.firstChild) node.append(drag.clone); }} style={{ width: drag.width, height: drag.height }}
        className="pointer-events-none rotate-[0.6deg] scale-[1.02] cursor-grabbing rounded-2xl shadow-2xl ring-1 ring-border [&>*]:h-full [&>*>section]:h-full" />}
    </DragOverlay>
    <p aria-live="polite" className="sr-only">{said}</p>
    {notice && <div role="status" className="fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 lg:bottom-6 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-4 rounded-xl bg-foreground px-4 py-3 text-sm text-background shadow-lg">
      <span>{notice.text}</span>
      {notice.action && <button type="button" onClick={notice.action.run} className="font-medium underline-offset-2 hover:underline">{notice.action.label}</button>}
      {notice.action && <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)} className="-mr-1 rounded p-1 hover:bg-background/20"><X className="size-4" aria-hidden="true" /></button>}
    </div>}
  </DndContext>;
}

type WidgetProps = { custom?: WidgetCustom; onCustomize: (next: WidgetCustom | undefined, text: string) => void; knowParts: (key: string, ids: string[]) => void; blank: boolean; onEmpty: (key: string, empty: boolean) => void; id: string; label: string; placed: Packed; saved: Cells; defaults: Cells; least: Cells; hint?: string; lifted: boolean; selected: boolean; resizing: boolean; children: ReactNode;
  report: (key: string, fit: WidgetFit) => void; onHide: () => void; onReset: () => void; onMoveKey: (event: KeyboardEvent) => void;
  onResizeStart: (event: ReactPointerEvent<HTMLElement>) => void; onResizeKey: (event: KeyboardEvent) => void };

function Widget({ custom, onCustomize, knowParts, blank, onEmpty, id, label, placed, saved, defaults, least, hint, lifted, selected, resizing, children, report, onHide, onReset, onMoveKey, onResizeStart, onResizeKey }: WidgetProps) {
  const { setNodeRef, setActivatorNodeRef, listeners, attributes } = useSortable({ id });
  const node = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = node.current;
    if (!element) return;
    const check = () => onEmpty(id, !!element.firstElementChild?.hasAttribute("data-tools"));
    check();
    const observer = new MutationObserver(check);
    observer.observe(element, { childList: true });
    return () => observer.disconnect();
  }, [id, onEmpty]);
  const [keyed, setKeyed] = useState(false);
  const actions = useRef({ onHide, onReset, onCustomize });
  useLayoutEffect(() => { actions.current = { onHide, onReset, onCustomize }; });
  const { w, h } = placed, cells = { w, h }, { w: leastW, h: leastH } = least, { w: defaultW, h: defaultH } = defaults;
  const slot = useMemo<WidgetSlot>(() => ({ label, cells: { w, h }, smallest: { w: leastW, h: leastH }, defaults: { w: defaultW, h: defaultH }, report: fit => report(id, fit),
    hide: () => actions.current.onHide(), resetSize: () => actions.current.onReset(),
    custom, customize: (next, text) => actions.current.onCustomize(next, text), knowParts: ids => knowParts(id, ids) }), [id, label, w, h, leastW, leastH, defaultW, defaultH, report, custom, knowParts]);
  const { onTouchStart, onMouseDown } = (listeners ?? {}) as Record<string, (event: SyntheticEvent) => void>;
  const tools = `transition-opacity ${lifted ? "invisible" : selected || resizing || keyed ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"}`;
  const phone = phoneCells(cells);
  const style = { "--x": placed.x + 1, "--y": placed.y + 1, "--w": placed.w, "--h": placed.h, "--pw": phone.w } as CSSProperties;
  const smallestNow = cells.w <= least.w && cells.h <= least.h;
  return <div ref={element => { node.current = element; setNodeRef(element); }} hidden={blank} data-widget={id} data-cells={sized(cells)} style={style} onTouchStart={onTouchStart} onMouseDown={event => { if (dragsWidget(event.target)) onMouseDown?.(event); }}
    className={`group relative min-w-0 [grid-column:span_var(--pw)] [grid-row:span_var(--h)] lg:[grid-column:var(--x)/span_var(--w)] lg:[grid-row:var(--y)/span_var(--h)] touch-manipulation [-webkit-touch-callout:none] pointer-coarse:select-none [&_h2]:cursor-grab [&_h3:first-child]:cursor-grab ${lifted ? "rounded-xl bg-muted/50 outline-2 outline-offset-0 outline-dashed outline-input [&>*]:opacity-0" : ""} ${selected ? "rounded-xl outline-2 outline-brand" : ""} ${resizing ? "z-10 rounded-xl outline-2 outline-brand" : ""}`}>
    <WidgetSlotContext.Provider value={slot}>{children}</WidgetSlotContext.Provider>
    <div data-tools className={`absolute -top-3 left-1/2 z-10 flex -translate-x-1/2 items-center rounded-full border border-border bg-card shadow-sm ${tools}`}>
      <button type="button" ref={setActivatorNodeRef} {...attributes} aria-label={`Move ${label}`} data-grip title="Drag to move" onMouseDown={onMouseDown} onKeyDown={onMoveKey}
        className="flex h-7 cursor-grab items-center rounded-full px-2.5 pointer-coarse:h-11 pointer-coarse:px-4 text-muted-foreground hover:text-foreground active:cursor-grabbing"><GripHorizontal className="size-4" aria-hidden="true" /></button>
    </div>
    {(resizing || keyed) && <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 bottom-2 z-20 flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-foreground shadow-lg">
      <span className="shrink-0 font-mono">{sized(cells)}{smallestNow ? " · smallest" : ""}{!same(saved, cells) && !resizing && saved.h < cells.h ? ` · needs ${cells.h} rows` : ""}</span>
      {hint && <span className="truncate text-muted-foreground">{hint}</span>}
    </div>}
    <button type="button" aria-label={`Resize ${label}, now ${sized(cells)}`} title="Drag to resize, or use the arrow keys" onPointerDown={onResizeStart} onKeyDown={event => { setKeyed(true); onResizeKey(event); }} onBlur={() => setKeyed(false)}
      className={`absolute right-0 bottom-0 z-30 hidden size-6 cursor-nwse-resize touch-none items-end justify-end rounded-br-xl p-1 lg:flex ${tools}`}>
      <span aria-hidden="true" className="size-3 border-r-2 border-b-2 border-muted-foreground/70 group-hover:border-brand" /></button>
  </div>;
}
