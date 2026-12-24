"use client";

import { useEffect, useState } from "react";
import { useBusy } from "@/components/use-busy";
import Link from "next/link";
import { IouCard } from "@/components/iou-card";
import { outlineButton, primaryButton, quietLink } from "@/components/form-styles";
import { decisionBody, decisionCard, evidenceLink, evidenceSummary } from "@/components/ui/decision";
import { decideAgentProposals, reopenProposal } from "@/lib/ai/agent-actions";
import { displayFormat } from "@/lib/display-format";
import { confirmRecurringCard, loadRecurringCards } from "./actions";
import { ConfirmSchedule } from "./forms";

type Card = { id: string; title: string; detail: string; conflict_key?: string };
type Loaded = Awaited<ReturnType<typeof loadRecurringCards>>;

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
  return <div className="divide-y divide-border not-in-data-flat:divide-y-0">{failed && <p role="alert" className="text-sm text-danger">Could not load these payments. <button type="button" className="underline" onClick={() => { setFailed(false); setLoaded(undefined); setAttempt(value => value + 1); }}>Try again</button></p>}{cards.map(card => detected(card)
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
  const reopen = () => start(async () => {
    setError(undefined);
    const failed = (await reopenProposal(card.id).catch(() => ({ error: "Could not undo. Try again." }))).error;
    if (failed) return setError(failed);
    setOutcome(undefined);
    onDecided?.(card.id, true);
  });
  return <section aria-label="Recurring proposal" className={decisionCard}><div className={decisionBody}>
    <div className="min-w-56 flex-1"><p className="font-medium">{card.title}</p>
      {price && card.detail && !outcome && <p className="mt-0.5 text-muted-foreground">{card.detail}</p>}
      {!outcome && details?.planned && <p className="mt-0.5 text-warning">Same amount and day as “{details.planned}”</p>}
      {!outcome && details && <details><summary className={evidenceSummary}>{details.transactions.length} {details.transactions.length === 1 ? "payment" : "payments"}</summary>
        <ul className="mt-1">{details.transactions.map(row => <li key={row.id}><Link href={`/money/transactions?transaction=${row.id}`} onClick={onNavigate} className={evidenceLink}><span className="w-24 shrink-0">{date(row.date)}</span><span className="min-w-0 flex-1 truncate">{row.description}</span><span>{money(row.amountMinor, details.currencyCode)}</span></Link></li>)}</ul></details>}
      {!outcome && hasDetails && details === null && <p className="mt-0.5 text-muted-foreground">These payments changed. <Link href="/money/recurring" onClick={onNavigate} className="underline">Open bills</Link></p>}</div>
    {error && <p role="alert" className="order-last basis-full text-danger">{error}</p>}
    {outcome ? <p role="status" className="text-muted-foreground">{outcome === "saved" ? <>Saved. <Link href="/money/recurring" onClick={onNavigate} className="underline">Open bills</Link></> : <>{price ? "Kept" : "Dismissed"}<button type="button" disabled={pending} aria-label={`Undo: ${card.title}`} onClick={reopen} className={`${quietLink} ml-3`}>Undo</button></>}</p>
      : <div className="flex flex-wrap items-center gap-2">
        {details ? <ConfirmSchedule title={price ? `Update ${details.name}` : details.name} trigger={price ? "Update" : "Yes"} triggerClassName={primaryButton}
          submitLabel={price ? "Save" : "Confirm"} action={confirmRecurringCard} hidden={{ proposalId: card.id, ...(deferRefresh ? { deferRefresh: "1" } : {}) }} categories={loaded?.categories ?? []}
          defaults={details} onDone={() => { setOutcome("saved"); onDecided?.(card.id); }} />
          : <button type="button" disabled className={primaryButton}>{price ? "Update" : "Yes"}</button>}
        <button type="button" disabled={pending} onClick={dismiss} className={outlineButton}>{price ? "Keep" : "No"}</button>
      </div>}
  </div></section>;
}
