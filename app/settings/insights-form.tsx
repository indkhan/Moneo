"use client";
import { startTransition, useRef, useState } from "react";
import { saveInsightPreferences, restoreInsights } from "@/app/insights/actions";
import type { InsightPreferences } from "@/lib/finance/insights";
import { formatInputAmount } from "@/lib/finance/format";
import { CurrencySelect } from "@/components/currency-select";
import { serialSave } from "@/lib/serial-save";
import { useDelay } from "@/lib/use-timeout";
import { amountControl, outlineButton } from "@/components/form-styles";
import { Row, Switch } from "./rows";
import { SaveStatus } from "./autosave";

type Status = Parameters<typeof SaveStatus>[0]["status"];

export function InsightsForm({ preferences, dismissedCount, locale }: { preferences: InsightPreferences; dismissedCount: number; locale?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const [status, setStatus] = useState<Status>(null);
  const [after] = useDelay();
  const saver = useRef<(() => Promise<void>) | null>(null);
  const request = () => (saver.current ??= serialSave(() => form.current ? new FormData(form.current) : null, async data => {
    if (!data) return;
    const result = await saveInsightPreferences({}, data).catch(() => ({ error: "Could not save insight preferences", saved: false }));
    startTransition(() => setStatus(result.error ? { section: "relevance", state: "failed", error: result.error } : { section: "relevance", state: "saved" }));
  }))();
  const changed = (delayMs: number) => { setStatus({ section: "relevance", state: "saving" }); after(() => void request(), delayMs); };
  return <>
    <form ref={form} onSubmit={event => event.preventDefault()} onChange={event => changed(event.target instanceof HTMLInputElement && event.target.type !== "checkbox" ? 700 : 0)} className="divide-y divide-border">
      <Row label="Important only" htmlFor="importantOnly" control={<Switch id="importantOnly" name="importantOnly" defaultChecked={preferences.important_only} />} />
      <Row label="Spending is up by at least" htmlFor="minimumChange" detail="And 20%" control={<><input id="minimumChange" name="minimumChange" defaultValue={formatInputAmount(preferences.minimum_change_minor, preferences.currency_code)} className={`${amountControl} w-24`} required />
        <CurrencySelect name="currency" label="Currency of that amount" defaultValue={preferences.currency_code} locale={locale} className="w-34" onChange={() => changed(0)} /></>} />
      <Row label="Days ahead for payments" htmlFor="upcomingDays" control={<input id="upcomingDays" type="number" name="upcomingDays" min={1} max={30} defaultValue={preferences.upcoming_days} className={`${amountControl} w-20`} required />} />
      <Row label="Show at most" htmlFor="maxItems" control={<input id="maxItems" type="number" name="maxItems" min={1} max={20} defaultValue={preferences.max_items} className={`${amountControl} w-20`} required />} />
    </form>
    {status && <div className="py-2"><SaveStatus status={status} />{status.state === "failed" && <p role="alert" className="text-sm text-danger">{status.error}</p>}</div>}
    {dismissedCount > 0 && <Row label={`${dismissedCount} dismissed`} control={<form action={restoreInsights}><button className={outlineButton}>Bring back</button></form>} />}
  </>;
}
