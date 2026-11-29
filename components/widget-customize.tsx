"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { Check, X } from "lucide-react";
import { ACCENT_NAMES, ACCENTS, CHART_TYPES, chooseLook, choosePart, type PartChoice, type WidgetCustom } from "@/lib/widget-custom";
import { segment, segmentedGroup } from "./segmented";

export type CustomizeOptions = { parts: { id: string; label: string }[]; charts: boolean; custom?: WidgetCustom };

const CHOICES: { choice: PartChoice | null; label: string; title: string }[] = [
  { choice: null, label: "Show", title: "Show when it fits" },
  { choice: "pin", label: "Pin", title: "Always show" },
  { choice: "hide", label: "Hide", title: "Never show" },
];
const SAID = { pin: "pinned", hide: "hidden" } as const;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const PHONE = "(max-width: 639px)";
const NOTICE_ROOM = 88;

export function WidgetCustomize({ name, options, customize, anchor, onClose }: {
  name: string; options: CustomizeOptions; customize: (next: WidgetCustom | undefined, text: string) => void; anchor: RefObject<HTMLElement | null>; onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closed = useRef(onClose);
  useLayoutEffect(() => { closed.current = onClose; });
  useLayoutEffect(() => {
    const element = panel.current, opener = anchor.current;
    if (!element) return;
    const place = () => {
      const rect = opener?.getBoundingClientRect();
      if (!rect || matchMedia(PHONE).matches) { element.style.top = element.style.left = ""; return; }
      element.style.top = `${Math.max(8, Math.min(rect.bottom + 4, innerHeight - element.offsetHeight - NOTICE_ROOM))}px`;
      element.style.left = `${Math.max(8, Math.min(rect.right - element.offsetWidth, innerWidth - element.offsetWidth - 8))}px`;
    };
    const toggled = (event: Event) => { if ((event as ToggleEvent).newState === "closed") closed.current(); };
    element.addEventListener("toggle", toggled);
    element.showPopover();
    place();
    element.querySelector<HTMLElement>("button[aria-pressed=true], button")?.focus();
    addEventListener("resize", place);
    addEventListener("scroll", place, true);
    return () => {
      element.removeEventListener("toggle", toggled);
      removeEventListener("resize", place);
      removeEventListener("scroll", place, true);
      const inside = element.contains(document.activeElement) || document.activeElement === document.body;
      if (element.matches(":popover-open")) element.hidePopover();
      if (inside) opener?.focus();
    };
  }, [anchor]);
  const { custom } = options, parts = custom?.parts ?? {};
  const shown = options.parts.filter(part => parts[part.id] !== "hide").length;
  const pick = (id: string, label: string, choice: PartChoice | null) => customize(choosePart(custom, id, choice), `${name}: ${label} ${choice ? SAID[choice] : "shown when it fits"}`);
  const heading = "eyebrow mb-1.5 text-muted-foreground";
  return <div ref={panel} popover="auto" role="dialog" aria-label={`Customize ${name}`}
    className="fixed inset-auto m-0 max-h-[calc(100dvh-96px)] w-80 overflow-y-auto rounded-xl border border-border bg-card p-4 text-foreground shadow-lg max-sm:inset-x-2 max-sm:bottom-[calc(9rem+env(safe-area-inset-bottom))] max-sm:max-h-[calc(100dvh-10rem)] max-sm:w-auto">
    <div className="mb-3 flex items-center gap-2">
      <p className="mr-auto min-w-0 truncate text-sm font-medium">Customize {name}</p>
      <button type="button" aria-label="Close" onClick={() => panel.current?.hidePopover()} className="-my-1 -mr-1.5 flex size-7 items-center justify-center rounded-md text-subtle hover:bg-muted hover:text-foreground pointer-coarse:size-11">
        <X className="size-4" aria-hidden="true" /></button>
    </div>
    {options.parts.length > 1 && <section aria-label="Parts" className="mb-4">
      <p className={heading}>Parts</p>
      <ul className="grid gap-1.5">{options.parts.map(part => {
        const chosen = parts[part.id] ?? null;
        return <li key={part.id} className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm">{part.label}</span>
          <div role="group" aria-label={part.label} className={`shrink-0 ${segmentedGroup}`}>{CHOICES.map(({ choice, label, title }) =>
            <button key={label} type="button" title={title} aria-pressed={chosen === choice} disabled={choice === "hide" && chosen !== "hide" && shown <= 1}
              onClick={() => { if (chosen !== choice) pick(part.id, part.label, choice); }} className={segment(chosen === choice)}>{label}</button>)}</div>
        </li>;
      })}</ul>
    </section>}
    {options.charts && <>
      <section aria-label="Chart type" className="mb-4">
        <p className={heading}>Chart</p>
        <div role="group" aria-label="Chart type" className={segmentedGroup}>{[undefined, ...CHART_TYPES].map(type =>
          <button key={type ?? "built"} type="button" aria-pressed={custom?.chart === type} onClick={() => { if (custom?.chart !== type) customize(chooseLook(custom, { chart: type }), `${name}: chart ${type ? `shown as ${type}` : "back to how it was built"}`); }}
            className={segment(custom?.chart === type)}>{type ? capital(type) : "As built"}</button>)}</div>
      </section>
      <section aria-label="Colour">
        <p className={heading}>Colour</p>
        <div role="group" aria-label="Colour" className="flex flex-wrap items-center gap-1.5">
          <button type="button" aria-pressed={!custom?.accent} onClick={() => { if (custom?.accent) customize(chooseLook(custom, { accent: undefined }), `${name}: colour back to how it was built`); }}
            className={segment(!custom?.accent)}>As built</button>
          {ACCENT_NAMES.map(accent => <button key={accent} type="button" aria-label={capital(accent)} title={capital(accent)} aria-pressed={custom?.accent === accent}
            onClick={() => { if (custom?.accent !== accent) customize(chooseLook(custom, { accent }), `${name}: colour set to ${accent}`); }}
            className="flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-card hover:ring-2 hover:ring-border aria-pressed:ring-2 aria-pressed:ring-foreground pointer-coarse:size-9" style={{ background: ACCENTS[accent] }}>
            {custom?.accent === accent && <Check className="size-3.5 text-card" aria-hidden="true" />}</button>)}
        </div>
      </section>
    </>}
    {custom && <button type="button" onClick={() => customize(undefined, `${name}: back to how it was built`)} className="mt-4 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline">Reset all</button>}
  </div>;
}
