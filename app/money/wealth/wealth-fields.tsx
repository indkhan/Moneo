"use client";

import { useState } from "react";
import { saveWealthItemSafely } from "./actions";
import { CurrencySelect } from "@/components/currency-select";
import { SafeForm } from "@/components/safe-form";
import type { WealthItem } from "@/lib/finance/wealth";
import { formatInputAmount } from "@/lib/finance/format";
import { control, fieldLabel, primaryButton } from "@/components/form-styles";

export function WealthFields({ itemId, requestId, kind, item, accounts, assumptions, pending, today, currency, locale }: { itemId: string; requestId: string; kind: WealthItem["kind"]; item?: WealthItem;
  accounts: { id: string; name: string; type: string; currency_code: string; archived_at?:string|null }[]; assumptions: { id: string; label: string; currency_code: string }[]; pending: { id: string; label: string; currency_code: string }[]; today: string; currency: string; locale?: string }) {
  const [code, setCode] = useState(item?.currency_code ?? currency), [linked, setLinked] = useState(item?.linked_account_id ?? "");
  const own = accounts.filter(account => account.currency_code === code), more = !!(item?.linked_account_id || item?.payment_assumption_id || item?.payment_transaction_id);
  const amount = (value: string | null | undefined) => value ? formatInputAmount(BigInt(value) < 0n ? -BigInt(value) : value, code) : "";
  return <SafeForm action={saveWealthItemSafely} className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 text-sm">
    <input type="hidden" name="id" value={itemId} /><input type="hidden" name="version" value={item?.version ?? 0} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="kind" value={kind} />
    {!linked && <input type="hidden" name="standaloneConfirmed" value="on" />}
    <label className={`${fieldLabel} col-span-2`}>Name<input name="name" required maxLength={120} defaultValue={item?.name} placeholder={kind === "holding" ? "Index fund, shares…" : kind === "debt" ? "Car loan, mortgage…" : "Home, car…"} className={control} /></label>
    {kind === "holding" ? <><label className={fieldLabel}>Quantity<input name="quantity" required inputMode="decimal" defaultValue={item?.quantity_text ?? ""} className={control} /></label><label className={fieldLabel}>Price each<input name="unitPrice" required inputMode="decimal" defaultValue={item?.unit_price_text ?? ""} className={control} /></label></>
      : <label className={fieldLabel}>{kind === "debt" ? "Still owed" : "Worth"}<input name="amount" required inputMode="decimal" defaultValue={amount(item?.amount_minor)} placeholder="0.00" className={control} /></label>}
    <label className={fieldLabel}>Currency{item ? <input name="currency" readOnly value={code} className={control} /> : <CurrencySelect name="currency" label="Currency" defaultValue={code} locale={locale} onChange={setCode} className="w-full" />}</label>
    <label className={fieldLabel}>Valued on<input name="asOf" required type="date" max={today} defaultValue={item?.as_of ?? today} className={control} /></label>
    {kind === "debt" ? <><label className={fieldLabel}>Interest a year (%)<input name="annualRate" required inputMode="decimal" defaultValue={item?.annual_rate_text ?? "0"} className={control} /></label>
      <label className={fieldLabel}>Payment a month<input name="monthlyPayment" required inputMode="decimal" defaultValue={amount(item?.monthly_payment_minor) || "0"} className={control} /></label>
      <label className={fieldLabel}>Next payment<input name="nextPaymentOn" type="date" defaultValue={item?.next_payment_on ?? today} className={control} /></label>
      <label className={fieldLabel}>Paid from<select name="paymentAccountId" defaultValue={item?.payment_account_id ?? ""} className={control}><option value="">Not in the forecast</option>{own.filter(account => ["checking", "savings", "cash", "wallet"].includes(account.type) && (!account.archived_at || account.id === item?.payment_account_id)).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label></>
      : <label className={fieldLabel}>Paid for it (optional)<input name="costBasis" inputMode="decimal" defaultValue={amount(item?.cost_basis_minor)} className={control} /></label>}
    <details open={more} className="col-span-2"><summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">Avoid counting twice</summary>
      <div className="mt-3 grid gap-4"><label className={fieldLabel}>Already inside an account<select name="linkedAccountId" value={linked} onChange={event => setLinked(event.target.value)} className={control}><option value="">No</option>{own.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        {kind === "debt" && <><label className={fieldLabel}>Payment is this bill<select name="paymentAssumptionId" defaultValue={item?.payment_assumption_id ?? ""} className={control}><option value="">None</option>{assumptions.filter(row => row.currency_code === code || row.id === item?.payment_assumption_id).map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label>
          <label className={fieldLabel}>Payment is pending as<select name="paymentTransactionId" defaultValue={item?.payment_transaction_id ?? ""} className={control}><option value="">None</option>{pending.filter(row => row.currency_code === code || row.id === item?.payment_transaction_id).map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label></>}</div></details>
    <button className={`${primaryButton} col-span-2 mt-1`}>{item ? "Save" : "Add"}</button>
  </SafeForm>;
}
