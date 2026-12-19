"use client";

import { useEffect, useState } from "react";
import { useBusy } from "@/components/use-busy";
import Link from "next/link";
import { IouCard } from "@/components/iou-card";
import { decideAgentProposals } from "@/lib/ai/agent-actions";
import { displayFormat } from "@/lib/display-format";
import { confirmRecurringCard, loadRecurringCards } from "./actions";
import { ScheduleDialog } from "./forms";

type Card = { id: string; title: string; detail: string; conflict_key?: string };
type Loaded = Awaited<ReturnType<typeof loadRecurringCards>>;

const primary = "min-h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50";
const secondary = "min-h-9 rounded-lg border border-border px-4 text-sm hover:bg-muted disabled:opacity-50";
const detected = (card: Card) => /^recurring_(new|price):/.test(card.conflict_key ?? "");

export function RecurringCards({ cards, onDecided, deferRefresh = false, locale, onNavigate }: {
  cards: Card[]; onDecided?: (id: string, undone?: boolean) => void; deferRefresh?: boolean; locale?: string; onNavigate?: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const missingIds = cards.filter(card => detected(card) && !(card.id in (loaded?.details ?? {}))).map(card => card.id).join(",");
  useEffect(() => {
    if (!missingIds) return;
    let cancelled = false;
    loadRecurringCards(missingIds.split(",")).then(
      next => {
        if (cancelled) return;
        setFailed(false);
        setLoaded(current => ({ details: { ...current?.details, ...next.details }, categories: next.categories, locale: next.locale }));
      },
      () => {
        if (cancelled) return;
        setLoaded(current => current ?? { details: {}, categories: [], locale: undefined });
        setFailed(true);
      },
    );
    return () => { cancelled = true; };
  }, [missingIds, attempt]);
  return <div className="space-y-3">{failed && <p role="alert" className="text-sm text-danger">Could not load these payments. <button type="button" className="underline" onClick={() => { setFailed(false); setLoaded(undefined); setAttempt(value => value + 1); }}>Try again</button></p>}{cards.map(card => detected(card)
    ? <RecurringCard key={card.id} card={card} loaded={loaded} locale={locale} deferRefresh={deferRefresh} onDecided={onDecided} onNavigate={onNavigate} />
    : <IouCard key={card.id} id={card.id} initial={{ ...card, status: "proposed", kind: "recurring_edit" }} locale={loaded?.locale ?? locale} onDecided={onDecided} />)}</div>;
}

function RecurringCard({ card, loaded, locale, deferRefresh, onDecided, onNavigate }: {
  card: Card; loaded?: Loaded; locale?: string; deferRefresh: boolean; onDecided?: (id: string, undone?: boolean) => void; onNavigate?: () => void;
}) {
  const [outcome, setOutcome] = useState<"saved" | "dismissed">();
  const [error, setError] = useState<string>();
  const [pending, start] = useBusy();
  const price = card.conflict_key?.startsWith("recurring_price:");
  const hasDetails = !!loaded && card.id in loaded.details;
  const details = loaded?.details[card.id];
  const { date, money } = displayFormat(loaded?.locale ?? locale ?? "en-GB");
  const dismiss = () => start(async () => {
    setError(undefined);
    setOutcome("dismissed");
    onDecided?.(card.id);
    const fail = (message: string) => { setOutcome(undefined); setError(message); onDecided?.(card.id, true); };
    try {
      const [result] = await decideAgentProposals([card.id], "reject", undefined, deferRefresh);
      if (result?.error) fail(result.error);
    } catch (cause) { fail(cause instanceof Error ? cause.message : "Could not save"); }
  });
  return <section aria-label="Recurring proposal" className="rounded-xl border border-border bg-card p-4">
    <p className="font-medium leading-snug">{card.title}</p>
    {price && card.detail && !outcome && <p className="mt-1 text-sm text-muted-foreground">{card.detail}</p>}
    {outcome ? <p role="status" className="mt-2 text-sm text-muted-foreground">{outcome === "saved" ? <>Saved. <Link href="/money/recurring" onClick={onNavigate} className="text-foreground underline">Open Recurring</Link></>
      : price ? "Kept current amount." : "Dismissed."}</p> : <>
      {details && <details className="mt-2.5 text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Show {details.transactions.length} {details.transactions.length === 1 ? "payment" : "payments"}</summary>
        <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-background">{details.transactions.map(row =>
          <li key={row.id}><Link href={`/money/transactions?transaction=${row.id}`} onClick={onNavigate} className="flex items-baseline gap-3 px-3 py-2 hover:bg-muted">
            <span className="shrink-0 font-mono text-xs text-muted-foreground">{date(row.date)}</span>
            <span className="min-w-0 flex-1 truncate">{row.description}</span>
            <span className="shrink-0 font-mono">{money(row.amountMinor, details.currencyCode)}</span></Link></li>)}</ul>
      </details>}
      {hasDetails && details === null && <p className="mt-2 text-sm text-muted-foreground">Payments changed since this was detected. <Link href="/money/recurring" onClick={onNavigate} className="underline">Check Recurring</Link> or dismiss.</p>}
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {details ? <ScheduleDialog title={price ? `Update ${details.name}` : `Confirm ${details.name}`} trigger={price ? "Update amount" : "Yes, recurring"} triggerClassName={primary}
          submitLabel={price ? "Save" : "Confirm recurring"} action={confirmRecurringCard} hidden={{ proposalId: card.id, ...(deferRefresh ? { deferRefresh: "1" } : {}) }} categories={loaded?.categories ?? []}
          defaults={details} onDone={() => { setOutcome("saved"); onDecided?.(card.id); }} />
          : <button type="button" disabled className={primary}>{hasDetails ? (price ? "Update amount" : "Yes, recurring") : "Loading…"}</button>}
        <button type="button" disabled={pending} onClick={dismiss} className={secondary}>{price ? "Keep current" : "Not recurring"}</button>
      </div>
    </>}
  </section>;
}
