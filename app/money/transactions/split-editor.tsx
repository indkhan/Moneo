"use client";

import { useState } from "react";
import { Layers, Plus, Users, X } from "lucide-react";
import { SafeForm } from "@/components/safe-form";
import { amountControl, chip, control, ghostButton, primaryButton } from "@/components/form-styles";
import { splitTransactionSafely } from "./actions";
import { formatMoney as formatCurrency, parseManualAmount } from "@/lib/finance/format";
import type { splitInput } from "@/lib/finance/transaction-input";
import type { Company } from "../shared-expenses/people-picker";
import { PeopleSplit } from "./people-split";
import { absMinor } from "@/lib/finance/minor";

export function SplitEditor({ id, version, amountMinor, currency, categories, query, requestId, locale, company, currentCategoryId = null, open = false }: {
  id: string; version: number; amountMinor: string; currency: string; categories: { id: string; name: string }[]; query: string; requestId: string; locale?: string;
  company: Company; currentCategoryId?: string | null; open?: boolean;
}) {
  const formatMoney = (amount: Parameters<typeof formatCurrency>[0], shareCurrency: string) => formatCurrency(amount, shareCurrency, locale);
  const [mode, setMode] = useState<"people" | "categories" | null>(open && BigInt(amountMinor) < 0n ? "people" : null);
  const [rows, setRows] = useState([{ amount: "", categoryId: "", note: "" }, { amount: "", categoryId: "", note: "" }]);
  const [preview, setPreview] = useState<ReturnType<typeof splitInput> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const parent = BigInt(amountMinor), total = absMinor(parent);
  const moneyOut = parent < 0n;
  const signed = (amount: string) => { const plain = amount.trim().replace(/^-/, ""); return plain && parent < 0n ? `-${plain}` : plain; };
  const input = rows.map(row => ({ ...row, amount: signed(row.amount), categoryId: row.categoryId || null }));
  let allocated: bigint | null = 0n;
  for (const row of rows) { if (!row.amount.trim()) continue; try { const minor = parseManualAmount(row.amount.trim().replace(/^-/, ""), currency); allocated = allocated === null ? null : allocated + minor; } catch { allocated = null; } }
  const left = allocated === null ? null : total - allocated;
  const invalidate = () => { setPreview(null); setError(null); };
  function change(index: number, key: "amount" | "categoryId" | "note", value: string) {
    setRows(rows.map((row, i) => i === index ? { ...row, [key]: value } : row)); invalidate();
  }
  const confirmPreview = async () => {
    try {
      const { splitInput } = await import("@/lib/finance/transaction-input");
      setPreview(splitInput(input, currency, BigInt(amountMinor)));
      setError(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Invalid allocations"); }
  };
  const toggle = (next: "people" | "categories") => { setMode(current => current === next ? null : next); invalidate(); };

  return <section aria-label="Split" className="space-y-4">
    <div className="flex flex-wrap gap-2">
      {moneyOut && <button type="button" aria-expanded={mode === "people"} onClick={() => toggle("people")} className={chip(mode === "people")}><Users className="size-4" aria-hidden="true" />Split with friends</button>}
      <button type="button" aria-expanded={mode === "categories"} onClick={() => toggle("categories")} className={chip(mode === "categories")}><Layers className="size-4" aria-hidden="true" />Split by category</button>
    </div>
    {mode === "people" && <div className="rounded-xl border border-border p-4">
      <PeopleSplit id={id} version={version} amountMinor={amountMinor} currency={currency} categories={categories} query={query} requestId={requestId} locale={locale} company={company} currentCategoryId={currentCategoryId} />
    </div>}
    <div hidden={mode !== "categories"} className="rounded-xl border border-border p-4">
      <SafeForm action={splitTransactionSafely} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="query" value={query} /><input type="hidden" name="children" value={JSON.stringify(input)} />
        <ul className="space-y-4">{rows.map((row, index) => <li key={index} className="space-y-2">
          <div className="flex items-center gap-2">
            <select aria-label="Category" value={row.categoryId} onChange={event => change(index, "categoryId", event.target.value)} className={`${control} flex-1`}><option value="">Uncategorized</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select>
            <input aria-label={`Amount (${currency})`} value={row.amount} onChange={event => change(index, "amount", event.target.value)} required inputMode="decimal" placeholder="0.00" className={`${amountControl} w-28`} />
            {rows.length > 2 && <button type="button" aria-label="Remove allocation" onClick={() => { setRows(rows.filter((_, i) => i !== index)); setPreview(null); }} className={`${ghostButton} shrink-0`}><X className="size-4" aria-hidden="true" /></button>}
          </div>
          <input aria-label="Allocation note" value={row.note} maxLength={500} onChange={event => change(index, "note", event.target.value)} placeholder="Note" className={`${control} w-full`} />
        </li>)}</ul>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {rows.length < 20 && <button type="button" onClick={() => { setRows([...rows, { amount: "", categoryId: "", note: "" }]); setPreview(null); }} className={`${ghostButton} -ml-3`}><Plus className="size-4" aria-hidden="true" />Add allocation</button>}
          <p role="status" className={`ml-auto text-right font-mono text-sm tabular-nums ${left !== null && left < 0n ? "text-danger" : "text-muted-foreground"}`}>{left === null ? "Check the amounts" : left === 0n ? `All ${formatMoney(total, currency)} allocated` : left > 0n ? `${formatMoney(left, currency)} left of ${formatMoney(total, currency)}` : `${formatMoney(-left, currency)} over ${formatMoney(total, currency)}`}</p>
        </div>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {!preview && <button type="button" onClick={() => void confirmPreview()} className={`${primaryButton} self-start`}>Preview splits</button>}
        {preview && <div className="flex flex-col gap-3 rounded-lg bg-muted p-3 text-sm">
          <ul className="space-y-1">{preview.map((row, index) => <li key={index} className="flex justify-between gap-3"><span className="min-w-0">{categories.find(category => category.id === row.category_id)?.name ?? "Uncategorized"}{row.note ? <span className="text-muted-foreground"> · {row.note}</span> : null}</span><span className="shrink-0 font-mono tabular-nums">{formatMoney(row.amount_minor, currency)}</span></li>)}</ul>
          <p className="text-muted-foreground">Spending uses these parts. The amount, balance and source stay the same.</p>
          <input type="hidden" name="confirmed" value="true" /><button className={`${primaryButton} self-start`}>Confirm splits</button>
        </div>}
      </SafeForm>
    </div>
  </section>;
}
