"use client";

import { useState } from "react";
import { saveWealthItemSafely } from "./actions";
import { CurrencySelect } from "@/components/currency-select";
import { SafeForm } from "@/components/safe-form";
import type { WealthItem } from "@/lib/finance/wealth";
import { formatInputAmount } from "@/lib/finance/format";
import { amountControl, control, fieldLabel, primaryButton, quietLink } from "@/components/form-styles";

export function WealthFields({ itemId, requestId, kind, item, accounts, assumptions, pending, today, currency, locale }: { itemId: string; requestId: string; kind: WealthItem["kind"]; item?: WealthItem;
  accounts: { id: string; name: string; type: string; currency_code: string; archived_at?:string|null }[]; assumptions: { id: string; label: string; currency_code: string }[]; pending: { id: string; label: string; currency_code: string }[]; today: string; currency: string; locale?: string }) {
  const [code, setCode] = useState(item?.currency_code ?? currency);
  const field = `${control} w-full`, amountField = `${amountControl} w-full`;
  return <SafeForm action={saveWealthItemSafely} className="mt-4 grid grid-cols-1 gap-x-4 gap-y-3 text-sm sm:grid-cols-2">
    <input type="hidden" name="id" value={itemId} /><input type="hidden" name="version" value={item?.version ?? 0} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="kind" value={kind} />
    <label className={fieldLabel}>Name<input name="name" required maxLength={120} defaultValue={item?.name} placeholder={kind === "holding" ? "Index fund, shares…" : kind === "debt" ? "Car loan, mortgage…" : "Home, car…"} className={field} /></label>
    <label className={fieldLabel}>Currency{item ? <input name="currency" readOnly value={code} className={field} /> : <span className="block"><CurrencySelect name="currency" label="Currency" defaultValue={code} locale={locale} onChange={setCode} /></span>}</label>
    {kind === "holding" ? <><label className={fieldLabel}>Quantity<input name="quantity" required inputMode="decimal" defaultValue={item?.quantity_text ?? ""} placeholder="0.125" className={amountField} /></label><label className={fieldLabel}>Unit price<input name="unitPrice" required inputMode="decimal" defaultValue={item?.unit_price_text ?? ""} placeholder="80.04" className={amountField} /></label></> : <label className={fieldLabel}>{kind === "debt" ? `Amount you still owe (${code})` : `Asset value (${code})`}<input name="amount" required inputMode="decimal" defaultValue={item ? formatInputAmount(BigInt(item.amount_minor) < 0n ? -BigInt(item.amount_minor) : item.amount_minor, code) : ""} placeholder="1000.00" className={amountField} />{kind === "debt" && <span>Deducted from net worth.</span>}</label>}
    <label className={fieldLabel}>Value as of<input name="asOf" required type="date" max={today} defaultValue={item?.as_of ?? today} className={field} /></label>
    {kind !== "debt" && <label className={fieldLabel}>Cost basis (optional)<input name="costBasis" inputMode="decimal" defaultValue={item?.cost_basis_minor ? formatInputAmount(item.cost_basis_minor, code) : ""} className={amountField} /></label>}
    <label className={fieldLabel}>Already in an account balance<select name="linkedAccountId" defaultValue={item?.linked_account_id ?? ""} className={field}><option value="">No, count it on its own</option>{accounts.filter(account => account.currency_code===code).map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency_code})</option>)}</select></label>
    <label className="flex items-center gap-2 sm:col-span-2"><input name="standaloneConfirmed" type="checkbox" defaultChecked={!!item && !item.linked_account_id} />Not already inside an account balance</label>
    {kind === "debt" && <><label className={fieldLabel}>Yearly interest (%)<input name="annualRate" required inputMode="decimal" defaultValue={item?.annual_rate_text ?? "0"} className={amountField} /></label><label className={fieldLabel}>Monthly repayment<input name="monthlyPayment" required inputMode="decimal" defaultValue={item?.monthly_payment_minor ? formatInputAmount(item.monthly_payment_minor, code) : "0"} className={amountField} /></label>
      <label className={fieldLabel}>Next repayment date<input name="nextPaymentOn" type="date" defaultValue={item?.next_payment_on ?? today} className={field} /></label>
      <label className={fieldLabel}>Pay from<select name="paymentAccountId" defaultValue={item?.payment_account_id ?? ""} className={field}><option value="">Not set (no repayment forecast)</option>{accounts.filter(account => account.currency_code===code && ["checking", "savings", "cash", "wallet"].includes(account.type) && (!account.archived_at || account.id===item?.payment_account_id)).map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency_code})</option>)}</select></label>
      <details open={!!(item?.payment_assumption_id || item?.payment_transaction_id)} className="sm:col-span-2"><summary className={`${quietLink} min-h-11 cursor-pointer content-center`}>Link an existing repayment (optional)</summary>
      <p className="text-xs text-muted-foreground">So the forecast doesn’t count it twice. Account, currency, date and amount must match.</p>
      <div className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2"><label className={fieldLabel}>Monthly schedule<select name="paymentAssumptionId" defaultValue={item?.payment_assumption_id ?? ""} className={field}><option value="">Add a new one</option>{assumptions.filter(assumption => assumption.currency_code === code || assumption.id === item?.payment_assumption_id).map(assumption => <option key={assumption.id} value={assumption.id}>{assumption.label}</option>)}</select></label>
      <label className={fieldLabel}>Pending payment<select name="paymentTransactionId" defaultValue={item?.payment_transaction_id ?? ""} className={field}><option value="">None</option>{pending.filter(transaction => transaction.currency_code === code || transaction.id === item?.payment_transaction_id).map(transaction => <option key={transaction.id} value={transaction.id}>{transaction.label}</option>)}</select></label></div></details></>}
    <button className={`${primaryButton} justify-self-start sm:col-span-2`}>{item ? "Save" : `Add ${kind === "holding" ? "investment" : kind}`}</button>
  </SafeForm>;
}
