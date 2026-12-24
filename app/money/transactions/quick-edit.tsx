"use client";

import { useState } from "react";
import { CategoryCombobox } from "@/components/category-combobox";
import { control, fieldLabel, primaryButton, textarea } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { quickEditTransactionSafely } from "./actions";

type Named = { id: string; name: string };

export function QuickEdit({ id, version, query, requestId, category, note, merchantId, categories, merchants, categoryLocked }: {
  id: string; version: number; query: string; requestId: string; category: string; note: string; merchantId: string; categories: Named[]; merchants: Named[]; categoryLocked: boolean;
}) {
  const [text, setText] = useState(category), [merchant, setMerchant] = useState(merchantId), [noteText, setNoteText] = useState(note);
  const dirty = text !== category || merchant !== merchantId || noteText !== note;
  return <SafeForm action={quickEditTransactionSafely} className="grid grid-cols-2 gap-3">
    {Object.entries({ id, version, query, requestId, originalCategory: category, originalNote: note, originalMerchant: merchantId, category: text }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <div className={fieldLabel}><span aria-hidden="true">Category</span><CategoryCombobox label="Category" options={categories} value={text} onChange={setText} allowCreate disabled={categoryLocked} placeholder="None" />{categoryLocked && <span>Split. Undo it to change.</span>}</div>
    <label className={fieldLabel}>Merchant<select name="merchant" value={merchant} onChange={event => setMerchant(event.target.value)} className={`${control} w-full`}><option value="">Unknown</option>{merchants.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
    <label className={`${fieldLabel} col-span-2`}>Note<textarea name="note" value={noteText} onChange={event => setNoteText(event.target.value)} maxLength={2000} rows={noteText.length > 60 ? 3 : 1} className={textarea} /></label>
    {dirty && <button className={`${primaryButton} col-span-2`}>Save</button>}
  </SafeForm>;
}
