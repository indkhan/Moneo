"use client";

import { useState, startTransition, useActionState, useEffect, useTransition } from "react";
import { CurrencySelect } from "@/components/ui/drawer";
import { control, fieldLabel, primaryButton } from "@/components/form-styles";
import { convertFx, minorDigits } from "@/lib/finance/fx";
import { formatMoney } from "@/lib/finance/format";
import { Switch } from "@/app/settings/rows";
import { setDailyRatesSafely, getMissingRates } from "./actions";
import Link from "next/link";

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
    <label className={fieldLabel}>From<CurrencySelect name="from" label="From currency" defaultValue={initialFrom} locale={locale} onChange={setFrom} /></label>
    <label className={fieldLabel}>To<CurrencySelect name="to" label="To currency" defaultValue={initialTo} locale={locale} onChange={setTo} /></label>
    <label className={fieldLabel}>Rate<input name="rate" required placeholder="1.08" inputMode="decimal" aria-label="Rate" value={rate} onChange={event => setRate(event.target.value)} className={control} /></label>
    <label className={fieldLabel}>On<input name="rateDate" required type="date" defaultValue={today} max={today} aria-label="Rate date" className={control} /></label>
    <p aria-live="polite" className="col-span-2 min-h-5 text-sm">{preview}</p>
    <button className={`${primaryButton} col-span-2`}>Add</button>
  </div>;
}

export function DailyToggle({ daily }: { daily: boolean }) {
  const [checked, setChecked] = useState(daily);
  const [state, submit, pending] = useActionState(setDailyRatesSafely, {});
  return <form>
    <label className="flex items-center justify-between gap-6 text-sm">
      <span>European Central Bank rates<span className="block text-[13px] text-muted-foreground">Updated daily</span></span>
      <Switch checked={checked} disabled={pending} onChange={next => { setChecked(next); const form = new FormData(); form.set("exchange_rates", next ? "daily" : "manual"); startTransition(() => submit(form)); }} /></label>
    {state.error && <p role="alert" className="mt-2 text-sm text-danger">{state.error}</p>}
  </form>;
}

const asked = new Set<string>();
export function MissingRates({ currencies, to, className = "" }: { currencies: string[]; to: string; className?: string }) {
  const key = [...currencies].sort().join(" "), [first = ""] = currencies;
  const [pending, start] = useTransition(), [checked, setChecked] = useState(() => asked.has(key));
  useEffect(() => {
    if (!key || asked.has(key)) return;
    asked.add(key);
    start(async () => { await getMissingRates(); setChecked(true); });
  }, [key]);
  if (!currencies.length) return null;
  const names = currencies.join(", ");
  return <p role="status" className={`text-[13px] ${className}`}>{pending || !checked ? <span className="text-muted-foreground">Getting {names} rates…</span>
    : <span className="text-warning">{names} not counted: no exchange rate. <Link href={`/plan/currency?from=${first}&to=${to}#add-rate`} className="underline underline-offset-2">Add one</Link></span>}</p>;
}
