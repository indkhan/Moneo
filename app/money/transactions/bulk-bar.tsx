"use client";

import { Users, X } from "lucide-react";
import { useState, useTransition } from "react";
import { CategoryCombobox } from "@/components/ui/drawer";
import { control, outlineButton, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/app-shell";
import { Drawer } from "@/components/ui/drawer";
import { iconButton } from "@/components/ui/page";
import { formatMoney } from "@/lib/finance/format";
import type { Company } from "@/app/money/shared-expenses/payback-review";
import { bulkEditInPlaceSafely, getCompany } from "./actions";
import { SplitTogether } from "@/app/money/shared-expenses/payback-review";

type Target = { id: string; version: number; description: string; kind: string; status: string; amount_minor: string; currency_code: string };
type Named = { id: string; name: string };
const MODES = { category: "Category", merchant: "Merchant", tags: "Tags", event: "Trip or event" } as const;
type Mode = keyof typeof MODES;

export function BulkBar({ targets, categories, merchants, query, requestId, locale, allSelected, onSelectAll, onClear, onApplied }: {
  targets: Target[]; categories: Named[]; merchants: Named[]; query: string; requestId: string; locale: string; allSelected: boolean; onSelectAll: () => void; onClear: () => void; onApplied: (requestId: string, count: number) => void;
}) {
  const [mode, setMode] = useState<Mode>("category");
  const [text, setText] = useState("");
  const [company, setCompany] = useState<Company | null>(null), [, load] = useTransition();
  const splittable = targets.filter(row => row.amount_minor.startsWith("-") && row.kind === "ordinary" && row.status === "posted");
  const typed = text.trim();
  const match = mode === "category" ? categories.find(item => item.name.toLowerCase() === typed.toLowerCase()) : undefined;
  const newCategory = mode === "category" && typed && !match ? typed : "";
  const value = mode === "category" ? match?.id ?? "" : text;
  const totals = new Map<string, bigint>();
  for (const row of targets) totals.set(row.currency_code, (totals.get(row.currency_code) ?? 0n) + BigInt(row.amount_minor));
  return <section aria-label="Bulk edit" className="sticky bottom-shelf mb-4 z-20 mx-auto mt-4 w-fit max-w-full rounded-2xl border border-border bg-card flex flex-wrap items-center gap-2 p-2 pl-4 shadow-[0_12px_40px_-12px_rgb(0_0_0/0.35)] max-lg:bottom-[calc(4.5rem+env(safe-area-inset-bottom))]">
    {splittable.length > 0 && <Drawer title={splittable.length === 1 ? "Split a payment" : `Split ${splittable.length} payments`} triggerClassName={`${outlineButton} order-1`} trigger={<><Users className="size-4" aria-hidden="true" />Split with friends</>} onOpen={() => load(async () => setCompany(await getCompany()))} onSaved={onClear}>
      {company ? <SplitTogether payments={splittable} company={company} requestId={requestId} locale={locale} /> : <p role="status" className="text-sm text-muted-foreground">Loading…</p>}</Drawer>}
    <SafeForm action={async (state, form) => {
      const result = await bulkEditInPlaceSafely(state, form);
      if (!result.error) onApplied(requestId, targets.length);
      return result;
    }} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="rows" value={JSON.stringify(targets.map(row => ({ id: row.id, version: row.version })))} />
      <input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="query" value={query} />
      <input type="hidden" name="mode" value={mode} /><input type="hidden" name="value" value={value} /><input type="hidden" name="newCategory" value={newCategory} /><input type="hidden" name="confirmed" value="true" />
      <p className="mr-2 whitespace-nowrap text-sm"><span className="font-medium">{targets.length} selected</span> <span className="text-muted-foreground">{[...totals].map(([currency, minor]) => formatMoney(minor, currency, locale)).join(" · ")}</span></p>
      {!allSelected && <button type="button" onClick={onSelectAll} className="mr-1 text-[13px] text-muted-foreground hover:text-foreground">Select page</button>}
      <select aria-label="Change" value={mode} onChange={event => { setMode(event.target.value as Mode); setText(""); }} className={control}>
        {Object.entries(MODES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {mode === "category" ? <CategoryCombobox label="Category" options={categories} value={text} allowCreate placeholder="No category" onChange={setText} className="w-48 max-w-full" />
      : mode === "merchant" ? <select aria-label="Merchant" value={text} onChange={event => setText(event.target.value)} className={`${control} w-48`}>
        <option value="">Unknown merchant</option>{merchants.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select> : <input aria-label={mode === "tags" ? "Tags, separated by commas" : "Group name"} placeholder={mode === "tags" ? "work, travel" : "Lisbon trip"} value={text} maxLength={mode === "event" ? 120 : 1000} onChange={event => setText(event.target.value)} className={`${control} w-48`} />}
      <button className={primaryButton}>Apply to {targets.length}</button>
      <button type="button" aria-label="Clear selection" title="Esc" onClick={onClear} className={iconButton}><X className="size-4.5" aria-hidden="true" /></button>
    </SafeForm>
  </section>;
}
