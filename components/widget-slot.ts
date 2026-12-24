"use client";

import { createContext, useContext } from "react";
import type { Cells } from "@/lib/home-cells";
import type { WidgetCustom } from "@/lib/widget-custom";

export type WidgetFit = { smallest?: number; tallest?: number; hint?: string };
export type WidgetSlot = { label: string; cells: Cells; smallest: Cells; defaults: Cells; hide?: () => void; resetSize?: () => void; report: (fit: WidgetFit) => void;
  custom?: WidgetCustom; customize?: (next: WidgetCustom | undefined, text: string) => void; knowParts?: (ids: string[]) => void };
export const WidgetSlotContext = createContext<WidgetSlot | null>(null);
export const useWidgetSlot = () => useContext(WidgetSlotContext);
