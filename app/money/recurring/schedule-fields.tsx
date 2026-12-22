"use client";

import { useId, useState } from "react";
import { control, fieldLabel } from "@/components/form-styles";
import { DirectionToggle } from "@/components/ui/direction";
import { scheduleCadences } from "@/lib/finance/cadences";
import { cadenceLabels } from "@/app/plan/ui";

export type ScheduleDefaults = { name: string; amount: string; direction: "out" | "in"; cadence: string; startsOn: string; endsOn?: string; category: string; currencyCode?: string };

export function ScheduleFields({ defaults, accounts, categories, cadences = scheduleCadences, cadenceName = "cadence", ends = false }: {
  defaults: ScheduleDefaults; accounts?: { id: string; name: string; currencyCode: string }[]; categories: string[]; cadences?: readonly string[]; cadenceName?: string; ends?: boolean;
}) {
  const [accountId, setAccountId] = useState(accounts?.[0]?.id ?? ""), listId = useId();
  const currency = accounts ? accounts.find(account => account.id === accountId)?.currencyCode : defaults.currencyCode;
  return <>
    <input type="hidden" name="shownStartsOn" value={defaults.startsOn} />{currency && <input type="hidden" name="currencyCode" value={currency} />}
    <DirectionToggle className="col-span-2" defaultValue={defaults.direction} />
    <label className={`${fieldLabel} col-span-2`}>Name<input name="name" required maxLength={120} defaultValue={defaults.name} placeholder="Rent" className={control} /></label>
    <label className={fieldLabel}>Amount{currency && ` (${currency})`}<input name="amount" required inputMode="decimal" pattern="\d+([.,]\d+)?" defaultValue={defaults.amount} placeholder="0.00" className={control} /></label>
    <label className={fieldLabel}>How often<select name={cadenceName} defaultValue={defaults.cadence} className={control}>{cadences.map(cadence => <option key={cadence} value={cadence}>{cadenceLabels[cadence as keyof typeof cadenceLabels]}</option>)}</select></label>
    <label className={fieldLabel}>Next<input name="startsOn" type="date" required aria-label="Next date" defaultValue={defaults.startsOn} className={control} /></label>
    {ends && <label className={fieldLabel}>Until<input name="endsOn" type="date" defaultValue={defaults.endsOn ?? ""} className={control} /></label>}
    <label className={ends ? `${fieldLabel} ${accounts ? "" : "col-span-2"}` : fieldLabel}>Category<input name="category" list={listId} maxLength={100} defaultValue={defaults.category} className={control} /></label>
    <datalist id={listId}>{categories.map(name => <option key={name} value={name} />)}</datalist>
    {accounts && <label className={fieldLabel}>Account<select name="accountId" required value={accountId} onChange={event => setAccountId(event.target.value)} className={control}>{accounts.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currencyCode})</option>)}</select></label>}
  </>;
}
