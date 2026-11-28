"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { WidgetSlotContext, type WidgetFit, type WidgetSlot } from "@/components/widget-frame";
import { CARD_SMALLEST, cellsLabel, type Cells } from "@/lib/home-cells";
import { cellPixels, spanPixels } from "@/lib/home-pack";

export type CardCellsProps = { label: string; cells: Cells; column: number; defaults?: Cells; smallest?: boolean; onFit?: (fit: WidgetFit) => void; resetSize?: () => void; children: ReactNode };

export function CardCells({ label, cells, column, defaults, smallest, onFit, resetSize, children }: CardCellsProps) {
  const [fit, setFit] = useState<WidgetFit>({});
  const report = useCallback((next: WidgetFit) => {
    setFit(current => current.smallest === next.smallest && current.hint === next.hint ? current : next);
    onFit?.(next);
  }, [onFit]);
  const least = Math.max(CARD_SMALLEST.h, fit.smallest ?? CARD_SMALLEST.h);
  const { w } = cells, h = smallest ? least : Math.max(cells.h, least);
  const slot = useMemo<WidgetSlot>(() => ({ label, cells: { w, h }, smallest: { w: CARD_SMALLEST.w, h: least }, defaults: defaults ?? { w, h }, report, resetSize }), [label, w, h, least, defaults, report, resetSize]);
  return <div data-cells={cellsLabel({ w, h })} className="max-w-full" style={{ width: spanPixels(w, column), height: cellPixels(h) }}>
    <WidgetSlotContext.Provider value={slot}>{children}</WidgetSlotContext.Provider>
  </div>;
}
