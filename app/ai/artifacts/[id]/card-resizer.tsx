"use client";

import { useCallback, useLayoutEffect, useRef, useState, useTransition, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RotateCcw } from "lucide-react";
import type { WidgetFit } from "@/components/widget-frame";
import { CardCells } from "@/components/cards/card-cells";
import { CARD_SMALLEST, cellsLabel, HOME_COLUMNS, HOME_ROWS, phoneCells, type Cells } from "@/lib/home-cells";
import { cellPixels, GRID_GAP, GRID_ROW, PREVIEW_COLUMN, spanPixels } from "@/lib/home-pack";
import { resizeCardVersion } from "../actions";

const PHONE_COLUMNS = 4;
const PHONE_BELOW = 480;
const same = (a: Cells, b: Cells) => a.w === b.w && a.h === b.h;
const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));
const STEPS: Partial<Record<string, [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const notSaved = () => ({ error: "The new size could not be saved; try again" });
const line = "color-mix(in oklab, var(--color-border) 30%, transparent)";

type Props = { cardId: string; version: number; label: string; suggested: Cells; original: Cells; home: Cells | null; children: ReactNode };

export function CardResizer({ cardId, version, label, suggested, original, home, children }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState<Cells | null>(null);
  const [held, setHeld] = useState<Cells | null>(null);
  const [saving, setSaving] = useState<Cells | null>(null);
  const [fit, setFit] = useState<WidgetFit>({});
  const onFit = useCallback((next: WidgetFit) => setFit(current => current.smallest === next.smallest && current.hint === next.hint ? current : next), []);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter(), pathname = usePathname(), search = useSearchParams();
  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    const read = () => setWidth(element.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const phone = width > 0 && width < PHONE_BELOW;
  const columns = phone ? PHONE_COLUMNS : HOME_COLUMNS;
  const column = phone ? (width - GRID_GAP * (columns - 1)) / columns : PREVIEW_COLUMN.desktop;
  const least: Cells = { w: CARD_SMALLEST.w, h: Math.max(CARD_SMALLEST.h, fit.smallest ?? CARD_SMALLEST.h) };
  const wanted = dragging ?? held ?? (pending ? saving : null) ?? suggested;
  const shown = { w: wanted.w, h: Math.max(wanted.h, least.h) };

  function save(next: Cells) {
    if (same(next, suggested)) return;
    setError(null);
    setSaving(next);
    start(async () => {
      const result = await resizeCardVersion(cardId, version, next).catch(notSaved);
      if ("error" in result) return setError(result.error);
      const query = new URLSearchParams(search);
      query.set("card", cardId);
      query.set("cv", String(result.version));
      router.replace(`${pathname}?${query}`, { scroll: false });
    });
  }
  function startResize(event: ReactPointerEvent<HTMLElement>) {
    const handle = event.currentTarget, node = handle.parentElement;
    if (!node || event.button !== 0 || phone || pending) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX, startY = event.clientY, boxWidth = node.offsetWidth, boxHeight = node.offsetHeight, from = shown;
    let cells = from;
    setDragging(cells);
    const move = (moved: PointerEvent) => {
      const next = { w: clamp(Math.round((boxWidth + moved.clientX - startX + GRID_GAP) / (column + GRID_GAP)), least.w, HOME_COLUMNS),
        h: clamp(Math.round((boxHeight + moved.clientY - startY + GRID_GAP) / (GRID_ROW + GRID_GAP)), least.h, Math.max(least.h, HOME_ROWS)) };
      if (same(next, cells)) return;
      cells = next;
      setDragging(cells);
    };
    const end = (ended: PointerEvent) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      setDragging(null);
      if (ended.type !== "pointercancel" && !same(cells, from)) save(cells);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end, { once: true });
    handle.addEventListener("pointercancel", end, { once: true });
  }
  function resizeKey(event: KeyboardEvent) {
    if (event.key === "Enter") return commitHeld();
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    if (pending) return;
    setHeld({ w: clamp(shown.w + step[0], least.w, HOME_COLUMNS), h: clamp(shown.h + step[1], least.h, Math.max(least.h, HOME_ROWS)) });
  }
  function commitHeld() {
    if (!held) return;
    setHeld(null);
    save(held);
  }

  const reset = same(suggested, original) ? undefined : () => save(original);
  const guides = { width: spanPixels(HOME_COLUMNS, column), minHeight: cellPixels(shown.h + 2),
    backgroundImage: `repeating-linear-gradient(to right, transparent 0 ${column}px, ${line} ${column}px ${column + GRID_GAP}px), repeating-linear-gradient(to bottom, transparent 0 ${GRID_ROW}px, ${line} ${GRID_ROW}px ${GRID_ROW + GRID_GAP}px)` };
  const status = pending ? `Saving ${cellsLabel(shown)}…` : error;
  return <div className="flex min-w-0 flex-col gap-3">
    <div role="group" aria-label={`Size of ${label}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-3 py-2 text-xs">
      <span className="font-mono text-foreground">{cellsLabel(phone ? phoneCells(shown) : shown)}{phone ? " on a phone" : ""}{shown.w <= least.w && shown.h <= least.h ? " · smallest" : ""}</span>
      <span className="text-muted-foreground">{same(shown, original) ? "Suggested size" : `Suggested ${cellsLabel(original)}`}{home && !same(home, shown) ? ` · Today shows it at ${cellsLabel(home)}` : ""}</span>
      {fit.hint && <span className="min-w-0 truncate text-muted-foreground">{fit.hint}</span>}
      <button type="button" disabled={!reset || pending} onClick={reset} className="ml-auto inline-flex min-h-8 items-center gap-1 rounded-lg px-2 font-medium hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent">
        <RotateCcw className="size-3.5" aria-hidden="true" />Reset to suggested</button>
      {status && <p role="status" className="basis-full text-muted-foreground">{status}</p>}
    </div>
    <div ref={area} className="min-w-0 overflow-x-auto pb-1">
      <div style={phone ? undefined : guides}>
      <div className={`relative w-fit max-w-full ${dragging ? "rounded-xl outline-2 outline-brand" : ""}`}>
        <CardCells label={label} cells={phone ? phoneCells(shown) : shown} column={column} defaults={original} onFit={onFit} resetSize={reset}>{children}</CardCells>
        {!phone && <button type="button" aria-label={`Resize ${label}, now ${cellsLabel(shown)}`} title="Drag to resize, or use the arrow keys. Saves a new version." aria-disabled={pending}
          onPointerDown={startResize} onKeyDown={resizeKey} onKeyUp={event => { if (STEPS[event.key]) commitHeld(); }} onBlur={commitHeld}
          className="absolute right-0 bottom-0 z-30 flex size-6 cursor-nwse-resize touch-none items-end justify-end rounded-br-xl p-1 aria-disabled:opacity-40">
          <span aria-hidden="true" className="size-3 border-r-2 border-b-2 border-muted-foreground/70 hover:border-brand" /></button>}
      </div>
      </div>
    </div>
  </div>;
}
