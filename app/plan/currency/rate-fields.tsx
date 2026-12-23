"use client";

import { useState } from "react";
import { CurrencySelect } from "@/components/currency-select";
import { control, fieldLabel, primaryButton } from "@/components/form-styles";
import { convertFx, minorDigits } from "@/lib/finance/fx";
import { formatMoney } from "@/lib/finance/format";

export function ratePreview(from: string, to: string, rate: string, locale?: string): string | null {
  if (from === to) return /^[A-Z]{3}$/.test(from) ? "Choose two different currencies." : null;
  if (!/^\d+(\.\d+)?$/.test(rate.trim())) return null;
  try {
    const sample = 100n * 10n ** BigInt(minorDigits(from));
    const result = convertFx({ amountMinor: sample, from, to, rate: rate.trim(), source: "preview", date: "2026-01-01" });
    if (result.status !== "available") return null;
    return `1 ${from} = ${rate.trim()} ${to}, so ${formatMoney(sample, from, locale)} shows as ${formatMoney(result.converted.amountMinor, to, locale)}.`;
  } catch { return null; }
}

export function RateFields({ from: initialFrom, to: initialTo, today, locale }: { from: string; to: string; today: string; locale?: string }) {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [rate, setRate] = useState("");
  const preview = ratePreview(from, to, rate, locale);
  return <div className="grid grid-cols-2 gap-x-3 gap-y-4">
    <label className={fieldLabel}>From<CurrencySelect name="from" label="From currency" defaultValue={initialFrom} locale={locale} onChange={setFrom} className="w-full" /></label>
    <label className={fieldLabel}>To<CurrencySelect name="to" label="To currency" defaultValue={initialTo} locale={locale} onChange={setTo} className="w-full" /></label>
    <label className={fieldLabel}>Rate<input name="rate" required placeholder="1.08" inputMode="decimal" aria-label="Rate" value={rate} onChange={event => setRate(event.target.value)} className={control} /></label>
    <label className={fieldLabel}>On<input name="rateDate" required type="date" defaultValue={today} max={today} aria-label="Rate date" className={control} /></label>
    <label className={`${fieldLabel} col-span-2`}>Source<input name="source" defaultValue="manual" maxLength={120} aria-label="Rate source" className={control} /></label>
    <p aria-live="polite" className="col-span-2 min-h-5 text-sm">{preview}</p>
    <button className={`${primaryButton} col-span-2`}>Add</button>
  </div>;
}
