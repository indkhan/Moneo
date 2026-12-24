"use client";

import { Check, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { matchCategories, type CategoryOption } from "@/components/category-combobox";
import { cn } from "@/lib/utils";
import { CategoryTile } from "./category";

const PANEL = { width: 256, height: 336, gap: 6 };

export function CategoryPicker({ value, options, onPick, label, allowCreate = true, disabled, className, children }: {
  value: string | null; options: CategoryOption[]; onPick: (name: string) => void; label: string; allowCreate?: boolean; disabled?: boolean; className?: string; children: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const typed = text.trim();
  const matches = matchCategories(options, text);
  const creates = allowCreate && typed && !options.some(option => option.name.toLowerCase() === typed.toLowerCase());
  const choices = [...matches.map(option => ({ key: option.id, name: option.name, create: false })), ...(creates ? [{ key: "+new", name: typed.slice(0, 100), create: true }] : []),
    ...(value && !typed ? [{ key: "-none", name: "", create: false }] : [])];
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => { document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active, id]);
  const place = () => {
    const box = button.current?.getBoundingClientRect(), element = panel.current;
    if (!box || !element) return;
    const below = window.innerHeight - box.bottom - PANEL.gap > PANEL.height || box.top < PANEL.height;
    element.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - PANEL.width - 8))}px`;
    element.style.top = `${below ? box.bottom + PANEL.gap : box.top - PANEL.gap - PANEL.height}px`;
  };
  const pick = (name: string) => { panel.current?.hidePopover(); if (name !== (value ?? "")) onPick(name); };
  return <>
    <button ref={button} type="button" popoverTarget={id} disabled={disabled} aria-label={label} data-category-picker className={className}>{children}</button>
    <div ref={panel} id={id} popover="auto" onBeforeToggle={event => { if (event.newState === "open") place(); }}
      onToggle={event => { setOpen(event.newState === "open"); setText(""); setActive(0); }}
      style={{ width: PANEL.width, maxHeight: PANEL.height }} className="fixed inset-auto m-0 overflow-hidden rounded-xl border border-border bg-card p-0 text-foreground shadow-[0_12px_40px_-12px_rgb(0_0_0/0.35)]">
      {open && <div className="flex max-h-[inherit] flex-col">
        <input ref={input} value={text} onChange={event => { setText(event.target.value); setActive(0); }} role="combobox" aria-expanded aria-controls={`${id}-list`} aria-activedescendant={`${id}-${active}`} aria-label={label} placeholder="Category" maxLength={100} autoComplete="off"
          className="h-11 shrink-0 border-b border-border bg-transparent px-3.5 text-sm outline-none placeholder:text-muted-foreground"
          onKeyDown={event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActive(current => Math.max(0, Math.min(choices.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)))); }
            const choice = choices[active];
            if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); if (choice) pick(choice.name); }
          }} />
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="min-h-0 flex-1 overflow-y-auto p-1.5">{choices.map((choice, index) => <li key={choice.key} id={`${id}-${index}`} role="option" aria-selected={index === active}
          onPointerMove={() => setActive(index)} onClick={() => pick(choice.name)} className={cn("flex h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-[13.5px]", index === active && "bg-muted", !choice.name && "text-muted-foreground")}>
          {choice.create ? <span className="grid size-6 place-items-center"><Plus className="size-4" aria-hidden="true" /></span> : <CategoryTile name={choice.name || null} className="size-6 rounded-md [&_svg]:size-3.5" />}
          <span className="min-w-0 flex-1 truncate">{choice.create ? `Create “${choice.name}”` : choice.name || "No category"}</span>
          {choice.name && choice.name === value && <Check className="size-4 text-muted-foreground" aria-hidden="true" />}
        </li>)}</ul>
      </div>}
    </div>
  </>;
}
