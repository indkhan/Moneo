"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import { outlineButton } from "@/components/form-styles";
import { Skeleton } from "@/components/skeleton";
import { Empty } from "@/components/ui/page";
import { WidgetSlotContext, type WidgetSlot } from "@/components/widget-slot";
import { cardOfSection } from "@/lib/customize/document";
import { bandsOf, resolvePage, type Placed } from "@/lib/customize/layout";
import { sectionInfo } from "@/lib/customize/registry";
import { cellPixels } from "@/lib/home-pack";
import { cn } from "@/lib/utils";
import { useCustomize } from "./provider";

const Tools = dynamic(() => import("./section-tools").then(module => module.SectionTools), { ssr: false });
const CanvasEmpty = dynamic(() => import("./section-tools").then(module => module.CanvasEmpty), { ssr: false });

const COLUMNS = { wide: 12, left: 6, right: 6 } as const;
const nothingToReport = () => undefined;

function CardSlot({ section, title, children }: { section: Placed; title: string; children: ReactNode }) {
  const h = section.rows ?? 4, w = COLUMNS[section.place];
  const slot = useMemo<WidgetSlot>(() => ({ label: title, cells: { w, h }, smallest: { w: 3, h: 3 }, defaults: { w, h }, report: nothingToReport }), [title, w, h]);
  return <div style={{ height: cellPixels(h) }} className="[&>*]:h-full"><WidgetSlotContext value={slot}>{children}</WidgetSlotContext></div>;
}

export function PageCanvas({ page, nodes, left, titles }: { page: string; nodes: Record<string, ReactNode>; left: string[]; titles: Record<string, string> }) {
  const { document, editing, pointed, askForNodes, openPanel } = useCustomize();
  const sections = resolvePage(page, document).filter(section => !section.hidden && (!cardOfSection(section.id) || Object.hasOwn(titles, section.id) || !Object.hasOwn(nodes, section.id)));
  const missing = sections.filter(section => !Object.hasOwn(nodes, section.id) && !left.includes(section.id)).map(section => section.id).join(" ");
  useEffect(() => { if (missing) askForNodes(missing); }, [missing, askForNodes]);
  const order = sections.map(section => section.id).join(" "), known = useRef<string[]>([]);
  useEffect(() => {
    const ids = order.split(" "), fresh = ids.filter(id => !known.current.includes(id)), arrived = known.current.length > 0 && fresh.length === 1 ? fresh[0] : undefined;
    known.current = ids;
    if (editing && arrived) window.document.querySelector(`[data-canvas] [data-section="${arrived}"]`)?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [order, editing]);
  const label = (id: string) => sectionInfo(page, id)?.label ?? titles[id] ?? "Card";
  const slot = (section: Placed) => {
    const { id } = section, node = nodes[id], waiting = !Object.hasOwn(nodes, id);
    if (!editing && !waiting && (node === null || node === undefined || node === false)) return null;
    const chosen = pointed?.page === page && pointed.section === id;
    return <div key={id} data-slot data-part="section" data-section={id} data-place={section.place} data-close={sectionInfo(page, id)?.close} style={editing ? { viewTransitionName: `slot-${id.replace(/[^a-z0-9]/gi, "-")}` } as CSSProperties : undefined}
      className={cn("min-w-0", editing && "group/slot relative scroll-mb-32 scroll-mt-8 cursor-grab rounded-sm outline-1 outline-offset-[11px] transition-[outline-color] outline-dashed", editing && (chosen ? "outline-2 outline-solid outline-brand" : "outline-input hover:outline-muted-foreground"))}>
      <div data-slot-body data-label={label(id)} inert={editing} className={editing ? "pointer-events-none select-none" : undefined}>
        {waiting ? <div style={{ height: cardOfSection(id) ? cellPixels(section.rows ?? 4) : 160 }}><Skeleton className="h-full" /></div> : cardOfSection(id) ? <CardSlot section={section} title={label(id)}>{node}</CardSlot> : node}
      </div>
      {editing && <Tools page={page} section={section} label={label(id)} />}
    </div>;
  };
  return <div data-canvas data-page={page} data-editing={editing || undefined} className={editing ? "pb-40 pt-9" : undefined}>
    {bandsOf(sections).map(band => {
      if (band.kind === "wide") return slot(band.section);
      const first = [...band.left, ...band.right][0];
      return <div key={`columns:${first?.id}`} data-columns={document.pages[page]?.split ?? "even"}>
        <div data-column="left">{band.left.map(slot)}</div><div data-column="right">{band.right.map(slot)}</div></div>;
    })}
    {!editing && !sections.length && <Empty action={<button type="button" onClick={() => openPanel("add")} className={outlineButton}>Add a card</button>}>Nothing here yet.</Empty>}
    {editing && <CanvasEmpty empty={!sections.length} />}
  </div>;
}
