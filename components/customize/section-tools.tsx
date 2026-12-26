"use client";

import { ChevronDown, ChevronUp, EyeOff, GripVertical, Plus, SlidersHorizontal, Square, Columns2, X } from "lucide-react";
import { useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef } from "react";
import { cardOfSection, LIMITS, type Split, pagePlaces, sectionOption, shownSections, type Placed, sectionInfo, dropAt, type Box, type Drop, type Place } from "@/lib/customize/layout";
import { GRID_GAP, GRID_ROW } from "@/lib/home-pack";
import type { Change } from "@/lib/customize/apply";
import { cn } from "@/lib/utils";
import { useCustomize } from "./provider";

const button = "grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 max-lg:size-10";
const SNAPS: [number, Split][] = [[0.42, "right"], [0.58, "even"], [0.82, "left"]];
export function SectionTools({ page, section, label }: { page: string; section: Placed; label: string }) {
  const { change, draft, settle, point, pointed, document } = useCustomize();
  const [open, setOpen] = useState(false);
  const { id, place } = section, card = cardOfSection(id), info = sectionInfo(page, id), options = Object.entries(info?.options ?? {});
  const order = shownSections(page, document), at = order.findIndex(item => item.id === id), columns = pagePlaces(page).length > 1;
  const chosen = pointed?.page === page && pointed.section === id;
  const startDrag = useSectionDrag((moving, { place: to, before, after }) => change([{ op: "place", page, section: moving, place: to, before, after }]));
  const beside = (by: number) => { const other = order[at + by]; if (other) change([{ op: "place", page, section: id, place: other.place, [by < 0 ? "before" : "after"]: other.id } as Change]); };
  const onKeyDown = (event: KeyboardEvent) => {
    const action = { ArrowUp: () => beside(-1), ArrowDown: () => beside(1), ArrowLeft: () => columns && change([{ op: "place", page, section: id, place: "left" }]), ArrowRight: () => columns && change([{ op: "place", page, section: id, place: "right" }]) }[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };
  const toggleWidth = () => change([{ op: "place", page, section: id, place: place === "wide" ? "left" : "wide" }]);

  function resize(event: ReactPointerEvent<HTMLElement>, edge: "left" | "right" | "bottom") {
    const slot = event.currentTarget.closest<HTMLElement>("[data-slot]"), canvas = slot?.closest<HTMLElement>("[data-canvas]");
    if (!slot || !canvas || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget, from = event.clientY, height = slot.offsetHeight;
    handle.setPointerCapture(event.pointerId);
    let last = "";
    const move = (moved: PointerEvent) => {
      const area = canvas.getBoundingClientRect(), changes: Change[] = [];
      if (edge === "bottom") {
        const rows = Math.max(LIMITS.rows.least, Math.min(LIMITS.rows.most, Math.round((height + moved.clientY - from + GRID_GAP) / (GRID_ROW + GRID_GAP))));
        changes.push({ op: "place", page, section: id, rows });
      } else {
        const share = (moved.clientX - area.left) / area.width, mine = edge === "right" ? share : 1 - share, snap = SNAPS.find(([most]) => mine < most)?.[1];
        if (!snap) changes.push({ op: "place", page, section: id, place: "wide" });
        else {
          const side = edge === "right" ? "left" : "right", split = snap === "even" ? "even" : (snap === "left") === (side === "left") ? "left" : "right";
          changes.push({ op: "place", page, section: id, place: side }, { op: "split", page, split });
        }
      }
      const key = JSON.stringify(changes);
      if (key !== last) { last = key; draft(changes); }
    };
    const end = (finished: PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      if (finished.type === "pointercancel") draft(null); else if (last) settle();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  return <>
    <button type="button" aria-label={`Select ${label}`} aria-pressed={chosen} onPointerDown={event => { if (event.pointerType === "mouse") startDrag(event); }} onClick={() => point(chosen ? null : { page, section: id, label })} className="absolute -inset-[11px] z-10 cursor-grab rounded-xl" />
    <div data-tools className={cn("absolute -top-8.5 left-0 z-20 flex max-w-full items-center rounded-lg border border-border bg-card p-0.5 shadow-md transition-opacity lg:opacity-0 lg:focus-within:opacity-100 lg:group-hover/slot:opacity-100", (chosen || open) && "lg:opacity-100")}>
      <button type="button" aria-label={`Move ${label}`} title="Drag to move" onPointerDown={startDrag} onKeyDown={onKeyDown} className="flex h-7 min-w-0 cursor-grab touch-none items-center gap-1 rounded-md pl-1 pr-2 text-[12.5px] font-medium hover:bg-muted max-lg:h-10"><GripVertical className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="truncate">{label}</span></button>
      <button type="button" aria-label={`Move ${label} up`} disabled={at < 1} onClick={() => beside(-1)} className={cn(button, "lg:hidden")}><ChevronUp className="size-4" aria-hidden="true" /></button>
      <button type="button" aria-label={`Move ${label} down`} disabled={at === order.length - 1} onClick={() => beside(1)} className={cn(button, "lg:hidden")}><ChevronDown className="size-4" aria-hidden="true" /></button>
      {columns && <button type="button" aria-label={place === "wide" ? `Make ${label} half width` : `Make ${label} full width`} title={place === "wide" ? "Half width" : "Full width"} onClick={toggleWidth} className={cn(button, "max-lg:hidden")}>{place === "wide" ? <Columns2 className="size-3.5" aria-hidden="true" /> : <Square className="size-3.5" aria-hidden="true" />}</button>}
      {options.length > 0 && <button type="button" aria-label={`${label} options`} title="Options" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(button, open && "bg-muted text-foreground")}><SlidersHorizontal className="size-3.5" aria-hidden="true" /></button>}
      {!info?.keep && <button type="button" aria-label={card ? `Remove ${label}` : `Hide ${label}`} title={card ? "Remove" : "Hide"} onClick={() => { point(null); change([{ op: "hide", page, section: id }], { say: `${card ? "Removed" : "Hid"} ${label}` }); }} className={button}>{card ? <X className="size-3.5" aria-hidden="true" /> : <EyeOff className="size-3.5" aria-hidden="true" />}</button>}
    </div>
    {open && <div role="group" aria-label={`${label} options`} className="absolute left-0 top-1 z-30 grid gap-3 rounded-xl border border-border bg-card p-3 shadow-xl">
      {options.map(([key, option]) => {
        const value = sectionOption(page, id, key, document), many = Array.isArray(value);
        return <div key={key}><p className="mb-1.5 text-xs text-muted-foreground">{option.label}</p><div className="flex flex-wrap gap-1">{option.choices.map(([choice, name]) => {
          const on = many ? value.includes(choice) : value === choice;
          return <Choice key={choice} on={on} onClick={() => change([{ op: "options", page, section: id, set: { [key]: many ? on ? value.filter(item => item !== choice) : [...value, choice] : choice } }])}>{name}</Choice>;
        })}</div></div>;
      })}
    </div>}
    {columns && <span data-tools aria-hidden="true" className={cn("pointer-events-none absolute inset-y-2 z-20 hidden items-center lg:flex", place === "right" ? "-left-4.5" : "-right-4.5")}><span onPointerDown={event => resize(event, place === "right" ? "left" : "right")} title="Drag to resize" className={cn("pointer-events-auto sticky bottom-[45vh] top-[45vh] block h-12 w-3.5 cursor-ew-resize touch-none bg-chart-input bg-clip-content px-1 opacity-0 transition-opacity group-hover/slot:opacity-70 hover:opacity-100!", chosen && "opacity-70")} /></span>}
    {card && <span data-tools aria-hidden="true" onPointerDown={event => resize(event, "bottom")} title="Drag to resize" className={cn("absolute -bottom-3.5 left-1/2 z-20 h-1.5 w-12 -translate-x-1/2 cursor-ns-resize touch-none rounded-full bg-chart-input opacity-0 transition-opacity group-hover/slot:opacity-70 hover:opacity-100! max-lg:opacity-70", chosen && "opacity-70")} />}
  </>;
}
export function Choice({ on, onClick, children, className }: { on: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return <button type="button" aria-pressed={on} onClick={onClick} className={cn("h-7 rounded-md px-2.5 text-[12.5px] font-medium transition-colors max-lg:h-9", on ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground", className)}>{children}</button>;
}
export function CanvasEmpty({ empty }: { empty: boolean }) {
  const { openPanel } = useCustomize();
  return <button type="button" onClick={() => openPanel("add")} className={cn("flex items-center justify-center gap-2 rounded-xl border border-dashed border-input text-sm text-muted-foreground transition-colors hover:border-muted-foreground hover:text-foreground", empty ? "h-48" : "h-16")}>
    <Plus className="size-4" aria-hidden="true" />Add</button>;
}

const START = 5;
const SCROLL_EDGE = 90;
function boxesOf(canvas: HTMLElement): Box[] {
  return [...canvas.querySelectorAll<HTMLElement>("[data-slot]")].map(node => {
    const { left, top, right, bottom } = node.getBoundingClientRect();
    return { id: node.dataset.section ?? "", place: (node.dataset.place ?? "wide") as Place, left, top, right, bottom };
  });
}
function ghostOf(node: HTMLElement) {
  const box = node.getBoundingClientRect(), scale = Math.min(1, 300 / box.width), ghost = document.createElement("div"), copy = node.querySelector<HTMLElement>("[data-slot-body]")?.cloneNode(true) as HTMLElement | undefined;
  ghost.dataset.ghost = "";
  ghost.className = "pointer-events-none fixed left-0 top-0 z-[80] overflow-hidden rounded-xl border border-border bg-background shadow-2xl";
  ghost.style.width = `${box.width * scale + 24}px`;
  ghost.style.maxHeight = "220px";
  if (copy) {
    copy.querySelectorAll("[id]").forEach(element => element.removeAttribute("id"));
    copy.style.cssText = `width:${box.width}px;transform:scale(${scale});transform-origin:0 0;margin:12px;height:${Math.min(box.height * scale, 200)}px`;
    ghost.append(copy);
  }
  document.body.append(ghost);
  return ghost;
}
function useSectionDrag(onDrop: (moving: string, drop: Drop) => void) {
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  return (event: ReactPointerEvent<HTMLElement>) => {
    const node = (event.target as Element).closest<HTMLElement>("[data-slot]"), canvas = node?.closest<HTMLElement>("[data-canvas]");
    if (!node || !canvas || event.button !== 0) return;
    const id = node.dataset.section ?? "", from = { x: event.clientX, y: event.clientY }, scroller = document.scrollingElement ?? document.documentElement;
    let pointer = from, ghost: HTMLElement | null = null, line: HTMLElement | null = null, drop: Drop | null = null, frame = 0;
    const tick = () => {
      const edge = pointer.y < SCROLL_EDGE ? pointer.y - SCROLL_EDGE : pointer.y > innerHeight - SCROLL_EDGE ? pointer.y - innerHeight + SCROLL_EDGE : 0;
      if (edge) scroller.scrollBy(0, edge / 5);
      const area = canvas.getBoundingClientRect();
      drop = dropAt(boxesOf(canvas), area, id, pointer);
      if (line) { line.style.display = drop ? "" : "none"; if (drop) Object.assign(line.style, { left: `${drop.line.left}px`, top: `${drop.line.top}px`, width: `${drop.line.width}px`, height: `${drop.line.height}px` }); }
      if (ghost) ghost.style.transform = `translate(${pointer.x + 14}px, ${pointer.y + 14}px) rotate(1deg)`;
      frame = requestAnimationFrame(tick);
    };
    const move = (moved: PointerEvent) => {
      pointer = { x: moved.clientX, y: moved.clientY };
      if (ghost || Math.hypot(pointer.x - from.x, pointer.y - from.y) < START) return;
      moved.preventDefault();
      ghost = ghostOf(node);
      line = document.createElement("div");
      line.className = "pointer-events-none fixed z-[79] rounded-full bg-chart-input shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-chart-input)_22%,transparent)] transition-[left,top,width,height] duration-100";
      document.body.append(line);
      node.style.opacity = "0.35";
      document.body.style.cursor = "grabbing";
      document.documentElement.toggleAttribute("data-dragging", true);
      tick();
    };
    const end = (finished?: PointerEvent | globalThis.KeyboardEvent) => {
      if (finished instanceof globalThis.KeyboardEvent && finished.key !== "Escape") return;
      if (finished instanceof globalThis.KeyboardEvent) { finished.stopPropagation(); finished.preventDefault(); drop = null; }
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", end, true);
      const dragged = !!ghost;
      ghost?.remove();
      line?.remove();
      node.style.opacity = "";
      document.body.style.cursor = "";
      document.documentElement.removeAttribute("data-dragging");
      stop.current = null;
      if (dragged) window.addEventListener("click", swallow, { capture: true, once: true });
      if (dragged) requestAnimationFrame(() => window.removeEventListener("click", swallow, { capture: true }));
      if (dragged && drop) onDrop(id, drop);
    };
    const cancel = () => { drop = null; end(); };
    const swallow = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault(); };
    stop.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", end, true);
  };
}
