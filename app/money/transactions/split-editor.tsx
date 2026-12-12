"use client";

import { useState } from "react";
import { SafeForm } from "@/components/safe-form";
import { splitTransactionSafely } from "./actions";
import { parseManualAmount, splitInput } from "@/lib/finance/transaction-input";
import { formatMoney as formatCurrency } from "@/lib/finance/format";
import type { ExpensePerson } from "@/lib/finance/shared-expense-types";
import { absMinor, buildPeopleSplit, type PeopleParticipant } from "../shared-expenses/share-view";

export function SplitEditor({ id, version, amountMinor, currency, categories, query, requestId, locale, people = [], currentCategoryId = null }: {
  id: string; version: number; amountMinor: string; currency: string; categories: { id: string; name: string }[]; query: string; requestId: string; locale?: string;
  people?: ExpensePerson[]; currentCategoryId?: string | null;
}) {
  const formatMoney = (amount: Parameters<typeof formatCurrency>[0], shareCurrency: string) => formatCurrency(amount, shareCurrency, locale);
  const [mode, setMode] = useState<"categories" | "people">("categories");
  const [rows, setRows] = useState([{ amount: "", categoryId: "", note: "" }, { amount: "", categoryId: "", note: "" }]);
  const [participants, setParticipants] = useState<PeopleParticipant[]>([{ name: "", personId: null }, { name: "", personId: null }]);
  const [shareMode, setShareMode] = useState<"even" | "exact">("even");
  const [meCategoryId, setMeCategoryId] = useState(currentCategoryId ?? "");
  const [extraCategories, setExtraCategories] = useState<{ amount: string; categoryId: string | null }[]>([]);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parent = BigInt(amountMinor), total = parent < 0n ? -parent : parent;
  const moneyOut = parent < 0n;
  const signed = (amount: string) => { const plain = amount.trim().replace(/^-/, ""); return plain && parent < 0n ? `-${plain}` : plain; };
  const input = rows.map(row => ({ ...row, amount: signed(row.amount), categoryId: row.categoryId || null }));
  let allocated: bigint | null = 0n;
  for (const row of rows) { if (!row.amount.trim()) continue; try { const minor = parseManualAmount(row.amount.trim().replace(/^-/, ""), currency); allocated = allocated === null ? null : allocated + minor; } catch { allocated = null; } }
  const left = allocated === null ? null : total - allocated;

  let built: ReturnType<typeof buildPeopleSplit> | null = null;
  let buildError: string | null = null;
  if (moneyOut) {
    try { built = buildPeopleSplit({ totalAbsMinor: absMinor(amountMinor), currency, meCategoryId: meCategoryId || null, extraCategories, mode: shareMode, participants, people }); }
    catch (cause) { buildError = cause instanceof Error ? cause.message : "Check the people shares"; }
  }
  const peopleStarted = participants.some(participant => participant.name.trim() || participant.amount?.trim());
  const invalidate = () => { setPreview(false); setError(null); };
  function change(index: number, key: "amount" | "categoryId" | "note", value: string) {
    setRows(rows.map((row, i) => i === index ? { ...row, [key]: value } : row)); invalidate();
  }
  function changeParticipant(index: number, patch: Partial<PeopleParticipant>) {
    setParticipants(participants.map((row, i) => i === index ? { ...row, ...patch } : row)); invalidate();
  }
  function nameParticipant(index: number, value: string) {
    const saved = people.find(person => person.name.trim().toLowerCase() === value.trim().toLowerCase());
    changeParticipant(index, { name: value, personId: saved?.id ?? null });
  }
  function changeExtraCategory(index: number, patch: Partial<(typeof extraCategories)[number]>) {
    setExtraCategories(extraCategories.map((row, i) => i === index ? { ...row, ...patch } : row));
    invalidate();
  }
  const canAddLine = participants.length + extraCategories.length < 19;
  const childrenValue = mode === "people" ? JSON.stringify(built?.children ?? []) : JSON.stringify(input);
  const confirmPreview = () => {
    if (mode === "people") {
      if (!built) { setError(buildError ?? "Check the people shares"); return; }
      setPreview(true); setError(null); return;
    }
    try { splitInput(input, currency, BigInt(amountMinor)); setPreview(true); setError(null); } catch (cause) { setError(cause instanceof Error ? cause.message : "Invalid allocations"); }
  };

  return <details className="mt-5 rounded border p-4"><summary className="cursor-pointer font-medium">{mode === "people" ? "Split with people" : "Split into categories"}</summary>
    <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Split mode">
      <button type="button" aria-pressed={mode === "categories"} onClick={() => { setMode("categories"); invalidate(); }} className={`rounded border px-3 py-1.5 text-sm ${mode === "categories" ? "bg-primary text-primary-foreground" : ""}`}>Categories</button>
      <button type="button" aria-pressed={mode === "people"} disabled={!moneyOut} onClick={() => { setMode("people"); invalidate(); }} className={`rounded border px-3 py-1.5 text-sm disabled:opacity-50 ${mode === "people" ? "bg-primary text-primary-foreground" : ""}`}>Split with people</button>
      {!moneyOut && <p className="text-sm text-muted-foreground">People splits are for money out, like a shared purchase.</p>}
    </div>
    {mode === "categories" ? <>
      <p className="mt-2 text-sm text-muted-foreground">Allocate {formatMoney(amountMinor, currency)} without changing the original amount, source or category. Balances count the original once; spending uses these allocations. Undo splits before linking transfers or refunds.</p>
      <SafeForm action={splitTransactionSafely} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="query" value={query} /><input type="hidden" name="children" value={childrenValue} />
        {rows.map((row, index) => <fieldset key={index} className="flex flex-wrap items-end gap-2 rounded border p-3"><legend className="text-xs">Allocation {index + 1}</legend>
          <label className="text-xs">Amount ({currency})<input value={row.amount} onChange={event => change(index, "amount", event.target.value)} required inputMode="decimal" className="block rounded border p-2" /></label>
          <label className="text-xs">Category<select value={row.categoryId} onChange={event => change(index, "categoryId", event.target.value)} className="block rounded border p-2"><option value="">Uncategorized</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label className="text-xs">Allocation note<input value={row.note} maxLength={500} onChange={event => change(index, "note", event.target.value)} className="block rounded border p-2" /></label>
          {rows.length > 2 && <button type="button" onClick={() => { setRows(rows.filter((_, i) => i !== index)); setPreview(false); }} className="text-xs underline">Remove allocation</button>}
        </fieldset>)}
        <p role="status" className={`text-sm ${left !== null && left < 0n ? "text-danger" : "text-muted-foreground"}`}>{left === null ? "Check the amounts: use digits and up to the currency’s decimals." : left === 0n ? `All ${formatMoney(total, currency)} allocated.` : left > 0n ? `${formatMoney(left, currency)} left to allocate of ${formatMoney(total, currency)}.` : `${formatMoney(-left, currency)} too much: the allocations must add up to ${formatMoney(total, currency)}.`}</p>
        {rows.length < 20 && <button type="button" onClick={() => { setRows([...rows, { amount: "", categoryId: "", note: "" }]); setPreview(false); }} className="mr-3 text-sm underline">Add allocation</button>}
        <button type="button" onClick={confirmPreview} className="rounded border px-3 py-2 text-sm">Preview splits</button>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {preview && <div className="rounded bg-muted p-3 text-sm"><p>Replace spending classification with {rows.length} allocations totaling exactly {formatMoney(amountMinor, currency)}. The source remains unchanged.</p><ul className="my-2">{splitInput(input, currency, BigInt(amountMinor)).map((row, index) => <li key={index}>{formatMoney(row.amount_minor, currency)} · {categories.find(category => category.id === row.category_id)?.name ?? "Uncategorized"} · {row.note}</li>)}</ul><input type="hidden" name="confirmed" value="true" /><button className="rounded bg-primary px-3 py-2 text-primary-foreground">Confirm splits</button></div>}
      </SafeForm>
    </> : <>
      <p className="mt-2 text-sm text-muted-foreground">Split {formatMoney(amountMinor, currency)} with people. Your share (Me) takes whatever is left, including rounding cents. The bank amount stays {formatMoney(amountMinor, currency)}; only your spending is your share.</p>
      <SafeForm action={splitTransactionSafely} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="query" value={query} /><input type="hidden" name="children" value={childrenValue} />
        <fieldset className="flex flex-wrap items-end gap-2 rounded border p-3"><legend className="text-xs">Me — remainder</legend>
          <p className="text-sm">{built ? formatMoney(built.meMinor, currency) : "—"}</p>
          <label className="text-xs">My category<select value={meCategoryId} onChange={event => { setMeCategoryId(event.target.value); invalidate(); }} className="block rounded border p-2"><option value="">Uncategorized</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          {extraCategories.map((row, index) => <div key={index} className="flex w-full flex-wrap items-end gap-2">
            <label className="text-xs">Amount ({currency})<input value={row.amount} onChange={event => changeExtraCategory(index, { amount: event.target.value })} inputMode="decimal" className="block rounded border p-2" /></label>
            <label className="text-xs">Additional category<select value={row.categoryId ?? ""} onChange={event => changeExtraCategory(index, { categoryId: event.target.value || null })} className="block rounded border p-2"><option value="">Uncategorized</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
            <button type="button" className="text-xs underline" onClick={() => { setExtraCategories(extraCategories.filter((_, i) => i !== index)); invalidate(); }}>Remove category</button>
          </div>)}
          {canAddLine && <button type="button" className="text-xs underline" onClick={() => { setExtraCategories([...extraCategories, { amount: "", categoryId: null }]); invalidate(); }}>Add another category</button>}
        </fieldset>
        <div className="flex gap-4 text-sm" role="radiogroup" aria-label="How to share">
          <label className="flex items-center gap-1.5"><input type="radio" name={`share-mode-${id}`} checked={shareMode === "even"} onChange={() => { setShareMode("even"); invalidate(); }} /> Evenly</label>
          <label className="flex items-center gap-1.5"><input type="radio" name={`share-mode-${id}`} checked={shareMode === "exact"} onChange={() => { setShareMode("exact"); invalidate(); }} /> Exact amounts</label>
        </div>
        <datalist id={`people-${id}`}>{people.map(person => <option key={person.id} value={person.name} />)}</datalist>
        {participants.map((participant, index) => <fieldset key={index} className="flex flex-wrap items-end gap-2 rounded border p-3"><legend className="text-xs">Person {index + 1}</legend>
          <label className="text-xs">Name<input value={participant.name} list={`people-${id}`} maxLength={100} onChange={event => nameParticipant(index, event.target.value)} placeholder="Pick a contact or type a new name" className="block rounded border p-2" /></label>
          {participant.personId ? <span className="text-xs text-muted-foreground">Saved contact</span> : participant.name.trim() ? <span className="text-xs text-muted-foreground">New person — added when you save</span> : null}
          {shareMode === "exact"
            ? <label className="text-xs">Amount ({currency})<input value={participant.amount ?? ""} onChange={event => changeParticipant(index, { amount: event.target.value })} inputMode="decimal" className="block rounded border p-2" /></label>
            : <p className="text-sm">{built ? formatMoney(built.shares[index]?.amountMinor ?? 0n, currency) : "—"}</p>}
          {participants.length > 1 && <button type="button" onClick={() => { setParticipants(participants.filter((_, i) => i !== index)); invalidate(); }} className="text-xs underline">Remove person</button>}
        </fieldset>)}
        <p role="status" className={`text-sm ${buildError && peopleStarted && !error ? "text-danger" : "text-muted-foreground"}`}>{built ? `Me ${formatMoney(built.meMinor, currency)} · ${built.shares.map(share => `${share.name} ${formatMoney(share.amountMinor, currency)}`).join(" · ")}` : peopleStarted && buildError ? buildError : `Add people to split ${formatMoney(total, currency)}.`}</p>
        {canAddLine && <button type="button" onClick={() => { setParticipants([...participants, { name: "", personId: null }]); invalidate(); }} className="mr-3 text-sm underline">Add person</button>}
        <button type="button" onClick={confirmPreview} className="rounded border px-3 py-2 text-sm">Preview splits</button>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {preview && built && <div className="rounded bg-muted p-3 text-sm">
          <p>Bank amount stays {formatMoney(amountMinor, currency)}. Your spending becomes {formatMoney(built.meMinor, currency)}.</p>
          <ul className="my-2">{built.children.slice(0, extraCategories.length + 1).map((child, index) => <li key={index}>{categories.find(category => category.id === child.categoryId)?.name ?? "Uncategorized"} · {formatMoney(absMinor(parseManualAmount(child.amount, currency)), currency)}</li>)}</ul>
          <ul className="my-2">{built.shares.map((share, index) => <li key={index}>{share.name}: {formatMoney(share.amountMinor, currency)} — will owe you that under Lent to people</li>)}</ul>
          <p className="text-muted-foreground">You can undo this split from the transaction afterwards.</p>
          <input type="hidden" name="confirmed" value="true" /><button className="rounded bg-primary px-3 py-2 text-primary-foreground">Confirm splits</button>
        </div>}
      </SafeForm>
    </>}
  </details>;
}
