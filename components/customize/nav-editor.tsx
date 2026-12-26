"use client";

import { ChevronDown, ChevronUp, Eye, EyeOff, GripVertical, House, Pencil, Pin, PinOff, Plus, Trash2 } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { navIcon } from "@/components/app-shell";
import { resolveNav, type NavRow } from "@/lib/customize/layout";
import { PINNABLE } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { useCustomize } from "./provider";

const tool = "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/10 hover:text-foreground disabled:opacity-25 max-lg:size-10";

export function NavEditor() {
  const { document: customization, change, openPanel } = useCustomize(), router = useRouter(), pathname = usePathname();
  const rows = resolveNav(customization), ids = rows.map(row => row.id);
  const [order, setOrder] = useState<string[] | null>(null), [moving, setMoving] = useState<string | null>(null), [naming, setNaming] = useState<string | null>(null), [pinning, setPinning] = useState(false);
  const list = useRef<HTMLUListElement>(null), stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const shown = (order ?? ids).flatMap(id => rows.find(row => row.id === id) ?? []);
  const commit = (next: string[]) => { if (next.join() !== ids.join()) change([{ op: "nav", order: next }]); };
  const step = (id: string, by: number) => { const at = ids.indexOf(id), to = at + by; if (to < 0 || to >= ids.length) return; const next = ids.toSpliced(at, 1); next.splice(to, 0, id); commit(next); };
  const start = customization.nav.start ?? "today";

  function drag(event: ReactPointerEvent<HTMLElement>, id: string) {
    const nodes = list.current;
    if (!nodes || event.button !== 0) return;
    event.preventDefault();
    let current = ids;
    setMoving(id);
    const move = (moved: PointerEvent) => {
      const others = [...nodes.querySelectorAll<HTMLElement>("[data-nav-row]")].filter(node => node.dataset.navRow !== id);
      const at = others.findIndex(node => { const box = node.getBoundingClientRect(); return moved.clientY < box.top + box.height / 2; });
      const next = others.map(node => node.dataset.navRow ?? "");
      next.splice(at < 0 ? next.length : at, 0, id);
      if (next.join() !== current.join()) { current = next; setOrder(next); }
    };
    const end = (finished?: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      stop.current = null;
      setMoving(null);
      setOrder(null);
      if (finished?.type === "pointerup") commit(current);
    };
    stop.current = () => end();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }
  const keys = (event: KeyboardEvent, id: string) => { const by = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0; if (by) { event.preventDefault(); step(id, by); } };
  const rename = (row: NavRow, name: string) => { setNaming(null); if (name.trim() !== row.label) change([{ op: "nav", rename: { [row.id]: name.trim() || null } }]); };
  const remove = (row: NavRow) => { change([{ op: "remove_page", page: row.id }], { say: `Removed ${row.label}` }); if (pathname === row.href) router.push("/"); };
  const pins = PINNABLE.filter(item => !ids.includes(item.id));

  return <div className="grid gap-2">
    <ul ref={list} aria-label="Sidebar" className="grid gap-0.5">{shown.map(row => {
      const Icon = navIcon(row.id, customization.own), at = ids.indexOf(row.id), first = start === row.id;
      return <li key={row.id} data-nav-row={row.id} className={cn("group/row flex h-8.5 items-center rounded-lg transition-colors max-lg:h-11", moving === row.id ? "bg-background shadow-md" : "hover:bg-foreground/5")}>
        <button type="button" aria-label={`Move ${row.label}`} onPointerDown={event => drag(event, row.id)} onKeyDown={event => keys(event, row.id)} className="grid h-full w-5 shrink-0 cursor-grab touch-none place-items-center text-subtle hover:text-foreground max-lg:w-8"><GripVertical className="size-3.5" aria-hidden="true" /></button>
        {naming === row.id ? <input autoFocus defaultValue={row.label} maxLength={40} aria-label={`Name for ${row.label}`} onFocus={event => event.target.select()} onBlur={event => rename(row, event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { event.preventDefault(); event.currentTarget.value = row.label; event.currentTarget.blur(); } }} className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-1.5 text-[13.5px] outline-none max-lg:text-base" />
          : <button type="button" onClick={() => router.push(row.href, { scroll: false })} className={cn("flex h-full min-w-0 flex-1 items-center gap-2 text-left text-[13.5px] font-medium", row.hidden && "opacity-40", pathname === row.href.split("?")[0] ? "text-foreground" : "text-muted-foreground")}><Icon className="size-[17px] shrink-0" strokeWidth={1.8} aria-hidden="true" /><span className="truncate">{row.label}</span></button>}
        <span className={cn("flex", naming === row.id && "hidden", "lg:hidden lg:group-focus-within/row:flex lg:group-hover/row:flex")}>
          <button type="button" aria-label={`Move ${row.label} up`} disabled={at < 1} onClick={() => step(row.id, -1)} className={cn(tool, "lg:hidden")}><ChevronUp className="size-4" aria-hidden="true" /></button>
          <button type="button" aria-label={`Move ${row.label} down`} disabled={at === ids.length - 1} onClick={() => step(row.id, 1)} className={cn(tool, "lg:hidden")}><ChevronDown className="size-4" aria-hidden="true" /></button>
          <button type="button" aria-label={`Rename ${row.label}`} title="Rename" onClick={() => setNaming(row.id)} className={tool}><Pencil className="size-3.5" aria-hidden="true" /></button>
          {!row.hidden && !first && <button type="button" aria-label={`Start on ${row.label}`} title="Open Moneo here" onClick={() => change([{ op: "nav", start: row.id }], { say: `Moneo opens on ${row.label}` })} className={cn(tool, "max-lg:hidden")}><House className="size-3.5" aria-hidden="true" /></button>}
          {row.kind === "own" ? <button type="button" aria-label={`Remove ${row.label}`} title="Remove" onClick={() => remove(row)} className={tool}><Trash2 className="size-3.5" aria-hidden="true" /></button>
            : row.kind === "pinned" && !row.hidden ? <button type="button" aria-label={`Unpin ${row.label}`} title="Unpin" onClick={() => change([{ op: "nav", unpin: [row.id] }])} className={tool}><PinOff className="size-3.5" aria-hidden="true" /></button>
            : <button type="button" aria-label={row.hidden ? `Show ${row.label}` : `Hide ${row.label}`} title={row.hidden ? "Show" : "Hide"} onClick={() => change([{ op: "nav", [row.hidden ? "show" : "hide"]: [row.id] }])} className={tool}>{row.hidden ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}</button>}
        </span>
        {first && start !== "today" && <House aria-label="Opens first" className="mr-2 size-3.5 shrink-0 text-subtle group-hover/row:hidden" />}
      </li>;
    })}</ul>
    <div className="flex flex-wrap items-center gap-1 pl-1">
      <button type="button" onClick={() => openPanel("add")} className="flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-foreground/5 hover:text-foreground max-lg:h-9"><Plus className="size-3" aria-hidden="true" />New page</button>
      {pins.length > 0 && <button type="button" aria-expanded={pinning} onClick={() => setPinning(!pinning)} className="flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-foreground/5 hover:text-foreground max-lg:h-9"><Pin className="size-3" aria-hidden="true" />Pin a page</button>}
      {pinning && pins.map(item => <button key={item.id} type="button" onClick={() => change([{ op: "nav", show: [item.id] }])} className="flex h-6.5 items-center gap-1 rounded-md border border-dashed border-input px-1.5 text-xs text-muted-foreground hover:border-muted-foreground hover:text-foreground max-lg:h-9 max-lg:px-2.5"><Plus className="size-3" aria-hidden="true" />{item.label}</button>)}</div>
  </div>;
}
