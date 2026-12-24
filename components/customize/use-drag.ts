"use client";

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { dropAt, type Box, type Drop } from "@/lib/customize/layout";
import type { Place } from "@/lib/customize/document";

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

export function useSectionDrag(onDrop: (moving: string, drop: Drop) => void) {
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
    const end = (finished?: PointerEvent | KeyboardEvent) => {
      if (finished instanceof KeyboardEvent && finished.key !== "Escape") return;
      if (finished instanceof KeyboardEvent) { finished.stopPropagation(); finished.preventDefault(); drop = null; }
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
