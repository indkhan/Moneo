"use client";

import { useState, type ReactNode } from "react";
import { chip } from "@/components/form-styles";

export function LinkChoices({ options, initiallyOpen }: { options: { key: string; label: string; panel: ReactNode }[]; initiallyOpen: boolean }) {
  const [open, setOpen] = useState<string | null>(initiallyOpen ? options[0]?.key ?? null : null);
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2">{options.map(option => <button key={option.key} type="button" aria-expanded={open === option.key} onClick={() => setOpen(current => current === option.key ? null : option.key)} className={chip(open === option.key)}>{option.label}</button>)}</div>
    {options.map(option => <div key={option.key} hidden={open !== option.key} className="space-y-4 rounded-xl border border-border p-4">{option.panel}</div>)}
  </div>;
}
