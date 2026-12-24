"use client";

import { useState } from "react";
import { associateOccurrence } from "./actions";
import { ActionForm } from "./forms";
import { chip, control, fieldLabel, primaryButton } from "@/components/form-styles";

type Schedule = { value: string; label: string; accountId: string | null; currency: string; amountMinor: string; dates: { value: string; label: string }[] };
type Transaction = { value: string; label: string; accountId: string; currency: string; amountMinor: string };

export function OccurrenceForm({ schedules, transactions }: { schedules: Schedule[]; transactions: Transaction[] }) {
  const [scheduleValue, setScheduleValue] = useState("");
  const [transactionValue, setTransactionValue] = useState("");
  const [date, setDate] = useState("");
  const schedule = schedules.find(row => row.value === scheduleValue);
  const options = schedule ? transactions.filter(row => row.currency === schedule.currency && (!schedule.accountId || row.accountId === schedule.accountId) && row.amountMinor.startsWith("-") === schedule.amountMinor.startsWith("-")) : transactions;
  return <ActionForm action={associateOccurrence} className="grid gap-4">
    <label className={fieldLabel}>Bill<select name="assumption" required className={control} value={scheduleValue} onChange={event => { setScheduleValue(event.target.value); setTransactionValue(""); setDate(""); }}><option value="" disabled>Choose</option>{schedules.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}</select></label>
    <div className="grid gap-2"><label className={fieldLabel}>Due on<input name="scheduledOn" type="date" required className={control} value={date} onChange={event => setDate(event.target.value)} /></label>
      {schedule && schedule.dates.length > 0 && <div className="flex flex-wrap gap-1.5">{schedule.dates.map(option => <button key={option.value} type="button" aria-pressed={date === option.value} onClick={() => setDate(option.value)} className={chip(date === option.value)}>{option.label}</button>)}</div>}</div>
    <label className={fieldLabel}>Paid with<select name="transaction" required className={control} value={transactionValue} onChange={event => setTransactionValue(event.target.value)}><option value="" disabled>Choose</option>{options.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}</select></label>
    <label className={fieldLabel}>Covers<select name="fulfillment" className={control}><option value="full">All of it</option><option value="partial">Part of it</option></select></label>
    <button className={primaryButton}>Match</button>
  </ActionForm>;
}
