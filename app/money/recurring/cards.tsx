"use client";

import { useEffect, useState, useActionState, useRef, type ReactNode, useId } from "react";
import { useBusy, SAVED_EVENT } from "@/components/app-shell";
import Link from "next/link";
import { IouCard } from "@/components/decision-card";
import { outlineButton, primaryButton, quietLink, decisionBody, decisionCard, evidenceLink, evidenceSummary, chip, control, fieldLabel } from "@/components/form-styles";
import { decideAgentProposals, reopenProposal } from "@/lib/ai/agent-actions";
import { displayFormat } from "@/lib/display-format";
import { confirmRecurringCard, loadRecurringCards, type ActionState, associateOccurrence } from "./actions";
import { Drawer } from "@/components/ui/drawer";
import { recurringCadences, cadenceLabels, scheduleCadences } from "@/lib/finance/cadences";
import { DirectionToggle } from "@/components/ui/page";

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

type Action = (state: ActionState, form: FormData) => Promise<ActionState>;
function Hidden({ values }: { values: Record<string, string> }) {
  return <>{Object.entries(values).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}</>;
}
export function ActionForm({ action, hidden = {}, className, children, onDone }: { action: Action; hidden?: Record<string, string>; className?: string; children: ReactNode; onDone?: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [state, submit, pending] = useActionState<ActionState, FormData>(async (previous, data) => {
    const next = await action(previous, data);
    if (next.done) { form.current?.dispatchEvent(new CustomEvent(SAVED_EVENT, { bubbles: true })); onDone?.(); }
    return next;
  }, {});
  return <form ref={form} action={submit} className={className}>
    <Hidden values={hidden} />
    <fieldset disabled={pending} className="contents">{children}</fieldset>
    {state.error && <p role="alert" className="col-span-full basis-full text-[13px] text-danger">{state.error}</p>}
  </form>;
}
export function ConfirmSchedule({ title, trigger, triggerLabel, triggerClassName, action, hidden, defaults, categories, submitLabel, onDone }: {
  title: string; trigger: ReactNode; triggerLabel?: string; triggerClassName: string; action: Action; hidden: Record<string, string>; defaults: ScheduleDefaults; categories: string[]; submitLabel: string; onDone?: () => void;
}) {
  return <Drawer title={title} trigger={trigger} triggerLabel={triggerLabel} triggerClassName={triggerClassName}>
    <ActionForm action={action} hidden={hidden} onDone={onDone} className="grid grid-cols-2 gap-x-3 gap-y-4">
      <ScheduleFields defaults={defaults} categories={categories} cadences={recurringCadences} cadenceName="scheduleCadence" /><button className={`${primaryButton} col-span-2 mt-2`}>{submitLabel}</button></ActionForm>
  </Drawer>;
}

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
