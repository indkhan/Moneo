"use client";

import { useState } from "react";
import { SafeForm } from "@/components/safe-form";
import { DirectionToggle } from "@/components/ui/direction";
import { createManualTransactionSafely } from "./actions";
import { control, fieldLabel, primaryButton } from "@/components/form-styles";

const field = `${control} w-full`;

export function ManualTransactionForm({ accounts, categories, today, requestId }: {
  accounts: { id: string; name: string; currency_code: string }[]; categories: { id: string; name: string }[]; today: string; requestId: string;
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const currency = accounts.find(account => account.id === accountId)?.currency_code;
  return <SafeForm action={createManualTransactionSafely} className="grid grid-cols-2 gap-x-3 gap-y-4">
    <input type="hidden" name="requestId" value={requestId} />
    <DirectionToggle className="col-span-2" />
    <label className={`${fieldLabel} col-span-2`}>Amount ({currency})<input name="amount" required maxLength={30} inputMode="decimal" placeholder="0.00" autoFocus className="h-14 w-full rounded-lg border border-input bg-card px-3 text-2xl font-semibold text-foreground" /></label>
    <label className={`${fieldLabel} col-span-2`}>Description<input name="description" required maxLength={500} className={field} /></label>
    <label className={fieldLabel}>Category<select name="categoryId" className={field}><option value="">None</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
    <label className={fieldLabel}>Date<input name="postedOn" type="date" required defaultValue={today} aria-label="Posting date" className={field} /></label>
    <label className={fieldLabel}>Account<select name="accountId" required value={accountId} onChange={event => setAccountId(event.target.value)} className={field}>{accounts.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency_code})</option>)}</select></label>
    <label className={fieldLabel}>Status<select name="status" defaultValue="posted" className={field}><option value="posted">Posted</option><option value="pending">Pending</option></select></label>
    <label className={`${fieldLabel} col-span-2`}>Note<input name="note" maxLength={2000} className={field} /></label>
    <button className={`${primaryButton} col-span-2 mt-2`}>Add transaction</button>
  </SafeForm>;
}
