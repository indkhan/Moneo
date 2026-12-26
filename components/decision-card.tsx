"use client";

import { useEffect, useState, useTransition } from "react";
import { primaryButton, decisionCard, control, outlineButton, quietLink, decisionBody, evidenceLink, evidenceSummary, ghostButton } from "./form-styles";
import { decideAgentProposals, loadAgentProposals, reopenProposal, loadIouProposal, type ChatProposal } from "@/lib/ai/agent-actions";
import { useBusy } from "./app-shell";
import Link from "next/link";
import { displayFormat } from "@/lib/display-format";
import { quietAction, Section } from "@/components/ui/page";
import { answer, takeBack } from "@/lib/question-actions";
import type { AnswerUndo, Question } from "@/lib/questions";
import { useNow } from "@/lib/use-polling";
import type { TradeReview } from "@/lib/scalable/orders";

type Row = Awaited<ReturnType<typeof loadAgentProposals>>[number];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID_PATTERN.test(value);
const cardRendersNothingForUnreadableSource = () => undefined;
function parseDecision(source: string): { ids: string[]; decision: "accept" | "reject" } | null {
  try {
    const raw = JSON.parse(source) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.decision !== "accept" && raw.decision !== "reject") return null;
    if (!Array.isArray(raw.ids) || raw.ids.length < 1 || raw.ids.length > 50 || !raw.ids.every(isUuid)) return null;
    return { ids: raw.ids, decision: raw.decision };
  } catch { cardRendersNothingForUnreadableSource(); return null; }
}
const label = { proposed: "Open", failed: "Failed", applying: "Applying", accepted: "Accepted", rejected: "Dismissed" } as Record<string, string>;
export function DecisionCard({ source }: { source: string }) {
  const request = parseDecision(source);
  const ids = request?.ids.join(",");
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  useEffect(() => { if (ids) loadAgentProposals(ids.split(",")).then(setRows, () => setRows([])); }, [ids]);
  if (!request) return null;
  if (!rows) return <p className="my-3 text-sm text-muted-foreground" role="status">Loading…</p>;
  if (!rows.length) return null;
  const { decision } = request;
  const open = rows.filter(row => row.status === "proposed" || row.status === "failed");
  const confirm = () => start(async () => {
    setError(undefined);
    try {
      const outcomes = await decideAgentProposals(open.map(row => row.id), decision);
      const failed = outcomes.filter(outcome => outcome.error);
      if (failed.length) setError(`${failed.length} could not be ${decision === "accept" ? "applied" : "dismissed"}: ${failed[0].error}`);
      setRows(await loadAgentProposals(rows.map(row => row.id)));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save"); }
  });
  return <section aria-label="Decision" className={decisionCard}>
    <p className="font-medium">{decision === "accept" ? "Accept" : "Dismiss"} {rows.length === 1 ? "this finding" : `these ${rows.length} findings`}</p>
    <ul className="mt-2 space-y-1 text-sm">{rows.map(row => <li key={row.id} className="flex justify-between gap-3"><span className="min-w-0 [overflow-wrap:anywhere]">{row.title}</span><span className="shrink-0 text-muted-foreground">{label[row.status] ?? row.status}</span></li>)}</ul>
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    {open.length > 0 && <button type="button" disabled={pending} onClick={confirm} className={`${primaryButton} mt-3`}>{decision === "accept" ? `Accept ${open.length}` : `Dismiss ${open.length}`}</button>}
  </section>;
}

const cardKeepsItsAcceptedStateWhenReloadFails = () => undefined;
type Proposal = Pick<ChatProposal, "id" | "title" | "detail" | "status"> & Partial<ChatProposal> & { conflict_key?: string };
export function IouCard({ id, initial, locale = "en-GB", onAccount, onDecided }: { id: string; initial?: Proposal; locale?: string; onAccount?: (id: string, accountId: string | undefined) => void; onDecided?: (id: string, undone?: boolean) => void }) {
  const [proposal, setProposal] = useState<Proposal | null | undefined>(initial);
  const [account, setAccount] = useState<string>();
  const [error, setError] = useState<string>();
  const [pending, start] = useBusy(), [dismissed, setDismissed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { if (!initial) loadIouProposal(id).then(setProposal, () => setUnavailable(true)); }, [id, initial, attempt]);
  if (unavailable) return <p role="alert" className="my-3 text-sm text-danger">Could not load this card. <button type="button" onClick={() => { setUnavailable(false); setAttempt(count => count + 1); }} className="underline">Try again</button></p>;
  if (proposal === undefined) return <p className="my-3 text-sm text-muted-foreground" role="status">Loading…</p>;
  if (!proposal) return null;
  if (proposal.trade) return <TradeCard id={id} proposal={{ ...proposal, trade: proposal.trade }} locale={locale} onChange={setProposal} />;
  const { date, money } = displayFormat(locale);
  const transaction = proposal.kind === "transaction_create";
  const balance = proposal.kind === "balance_set";
  const recurring = proposal.kind === "recurring_edit";
  const own = proposal.kind === "own_transfer";
  const organize = proposal.kind === "organize_answer";
  const shared = proposal.kind === "shared_split";
  const agent = proposal.kind === "mcp_action";
  const cashWithdrawal = proposal.kind === "cash_withdrawal";
  const chosen = account ?? proposal.selected ?? "";
  const createsCash = (transaction || cashWithdrawal) && !chosen && !!proposal.createsCash;
  const needsChoice = (transaction || cashWithdrawal) && !chosen && !createsCash;
  const decide = (decision: "accept" | "reject") => start(async () => {
    const before = proposal;
    setError(undefined);
    setProposal({ ...proposal, status: decision === "accept" ? "accepted" : "rejected" });
    setDismissed(decision === "reject");
    onDecided?.(id);
    try {
      const [outcome] = await decideAgentProposals([id], decision, (transaction || cashWithdrawal) && chosen ? chosen : undefined);
      if (outcome.error) { setProposal(before); setError(outcome.error); onDecided?.(id, true); }
      else if (decision === "accept") loadIouProposal(id).then(loaded => loaded && setProposal(loaded), cardKeepsItsAcceptedStateWhenReloadFails);
    } catch (cause) { setProposal(before); setError(cause instanceof Error ? cause.message : "Could not save"); onDecided?.(id, true); }
  });
  const reopen = () => start(async () => {
    setError(undefined);
    const failed = (await reopenProposal(id).catch(() => ({ error: "Could not undo. Try again." }))).error;
    if (failed) return setError(failed);
    setDismissed(false);
    setProposal(await loadIouProposal(id).catch(() => null) ?? { ...proposal, status: "proposed", result: null });
    onDecided?.(id, true);
  });
  const named = (verb: string) => recurring ? undefined : `${verb}: ${proposal.title}`;
  const open = proposal.status === "proposed" || proposal.status === "failed";
  const done = agent ? <>Done. {proposal.result?.href && <Link href={proposal.result.href} className="underline">Open</Link>}</>
    : transaction ? <>Added. {proposal.result?.href && <Link href={proposal.result.href} className="underline">Open transaction</Link>}
    {proposal.result?.createdAccount && <> A Cash account was created; <Link href="/money/accounts" className="underline">set its balance</Link> to count it in net worth.</>}</>
    : balance ? <>Saved. <Link href="/money/accounts" className="underline">See it on Accounts</Link></>
    : recurring ? <>Saved. <Link href="/money/recurring" className="underline">See it on Recurring</Link></>
    : cashWithdrawal ? <>Added to your cash. <Link href="/money/accounts" className="underline">See it on Accounts</Link></>
    : own ? <>Moved to transfers. {proposal.result?.href && <Link href={proposal.result.href} className="underline">Open transaction</Link>}</>
    : shared ? <>Split. {proposal.result?.href && <Link href={proposal.result.href} className="underline">Open transaction</Link>}</>
    : organize ? <>Labelled. <Link href="/money/organize" className="underline">See it in the AI organizer</Link></>
    : <>Added. <Link href="/money/wealth" className="underline">See it in Wealth</Link></>;
  return <section aria-label={agent ? "Agent proposal" : transaction ? "Transaction proposal" : balance ? "Balance proposal" : recurring ? "Recurring proposal" : own ? "Own account proposal" : shared ? "Shared split proposal" : organize ? "Organize proposal" : cashWithdrawal ? "Cash withdrawal proposal" : "Loan proposal"} className={decisionCard}>
    <div className={decisionBody}><div className="min-w-56 flex-1">
    <p className="font-medium">{proposal.title}</p>
    {proposal.detail && <p className="mt-0.5 text-pretty text-muted-foreground">{proposal.detail}</p>}
    {open && !!proposal.transactions?.length && <details>
      <summary className={evidenceSummary}>{proposal.transactions.length === 1 ? "Transaction" : `${proposal.transactions.length} transactions`}</summary>
      <ul className="mt-1">{proposal.transactions.map(row => <li key={row.id}>
        <Link href={`/money/transactions?transaction=${row.id}`} className={evidenceLink}><span className="w-24 shrink-0">{date(row.date)}</span><span className="min-w-0 flex-1 truncate">{row.description}</span><span>{money(row.amountMinor, row.currency)}</span></Link></li>)}</ul>
    </details>}
    </div>
    {error && <p role="alert" className="order-last basis-full text-danger">{error}</p>}
    {open ? <div className="flex flex-wrap items-center gap-2">
      {(transaction || (cashWithdrawal && (proposal.accounts?.length ?? 0) > 1)) && proposal.accounts && <label className="flex w-full min-w-0 items-center gap-2 text-sm sm:w-auto"><span className="text-muted-foreground">{cashWithdrawal ? "To" : "From"}</span>
        <select value={chosen} onChange={event => { setAccount(event.target.value); onAccount?.(id, event.target.value || undefined); }} disabled={pending} className={`${control} w-full flex-1 truncate sm:w-auto sm:max-w-48`}>
          {!chosen && <option value="">{createsCash ? "New Cash account" : "Choose an account"}</option>}
          {proposal.accounts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
      <button type="button" aria-label={named(agent ? "Apply" : own ? "Yes, it’s mine" : shared ? "Split" : organize ? "Label" : balance ? "Save" : createsCash ? "Create Cash account and add" : cashWithdrawal ? "Add to cash" : "Add")} disabled={pending || needsChoice} onClick={() => decide("accept")} className={primaryButton}>{agent ? "Apply" : proposal.conflict_key?.startsWith("recurring_new:") ? "Yes, recurring" : recurring ? "Confirm" : own ? "Yes, it’s mine" : shared ? "Split" : organize ? "Label rows" : balance ? "Save" : createsCash ? "Create Cash account and add" : cashWithdrawal ? "Add to cash" : "Add"}</button>
      <button type="button" aria-label={named(own ? "Not mine" : "Dismiss")} disabled={pending} onClick={() => decide("reject")} className={outlineButton}>{proposal.conflict_key?.startsWith("recurring_new:") ? "Not recurring" : proposal.conflict_key?.startsWith("recurring_price:") ? "Keep old amount" : own ? "Not mine" : "Dismiss"}</button>
    </div> : <p role="status" className="text-muted-foreground">{proposal.status === "accepted" ? done : "Dismissed"}{(proposal.status === "accepted" ? proposal.result?.snapshotId !== undefined : dismissed) && <button type="button" disabled={pending} aria-label={named("Undo")} onClick={reopen} className={`${quietLink} ml-3`}>Undo</button>}</p>}
    </div>
  </section>;
}

const groupRendersNothingForUnreadableSource = () => undefined;
export function ProposalGroup({ source }: { source: string }) {
  let ids: string[] | null = null;
  try {
    const raw = JSON.parse(source);
    if (Array.isArray(raw) && raw.length >= 2 && raw.length <= 50 && raw.every(isUuid)) ids = raw;
  } catch { groupRendersNothingForUnreadableSource(); }
  const [accounts, setAccounts] = useState<Record<string, string | undefined>>({});
  const [round, setRound] = useState(0);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  if (!ids) return null;
  const addAll = () => start(async () => {
    setError(undefined);
    const failed: string[] = [];
    for (const id of ids) {
      try { const [outcome] = await decideAgentProposals([id], "accept", accounts[id]); if (outcome.error) failed.push(outcome.error); }
      catch (cause) { failed.push(cause instanceof Error ? cause.message : "Could not save"); }
    }
    if (failed.length) setError(`${failed.length} could not be added: ${failed[0]}`);
    setRound(current => current + 1);
  });
  return <div className="my-3">
    {ids.map(id => <IouCard key={`${id}:${round}`} id={id} onAccount={(card, account) => setAccounts(current => ({ ...current, [card]: account }))} />)}
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    <button type="button" disabled={pending} onClick={addAll} className="min-h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">{pending ? "Adding…" : `Add all ${ids.length}`}</button>
  </div>;
}

type Answered = { question: Question; label: string; undo?: AnswerUndo; applied: number };
function QuestionRow({ question, answered, locale, onAnswer, onUndone }: { question: Question; answered?: Answered; locale: string; onAnswer: (answered: Answered) => void; onUndone: () => void }) {
  const { date, money } = displayFormat(locale), [busy, start] = useBusy(), [error, setError] = useState<string>();
  const choose = (value: string, label: string) => start(async () => {
    setError(undefined);
    const result = await answer(question.key, value).catch(() => ({ error: "Could not save. Try again." }));
    if ("error" in result) setError(result.error); else onAnswer({ question, label, ...result });
  });
  const undo = (token: AnswerUndo) => start(async () => {
    setError(undefined);
    const result = await takeBack(token).catch(() => ({ error: "Could not undo. Try again." }));
    if (result.error) setError(result.error); else onUndone();
  });
  return <li className="flex min-h-14 flex-wrap items-start gap-x-4 gap-y-2 py-3 text-sm">
    <div className="min-w-48 flex-1">
      <p className="text-pretty font-medium leading-6">{question.title}</p>
      {!answered && question.payments.length > 0 ? <details><summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">{question.detail}</summary>
        <ul className="mt-1">{question.payments.map(row => <li key={row.id}><Link href={`/money/transactions?transaction=${row.id}`} className={evidenceLink}><span className="w-24 shrink-0">{date(row.date)}</span><span className="min-w-0 flex-1 truncate">{row.description}</span><span>{money(row.amountMinor, row.currency)}</span></Link></li>)}</ul></details>
        : question.detail && <p className="text-[13px] text-muted-foreground">{question.detail}</p>}
      {error && <p role="alert" className="mt-1 text-[13px] text-danger">{error}</p>}
    </div>
    {answered ? <p role="status" className="flex min-h-9 items-center gap-1 text-muted-foreground"><span className="text-foreground">{answered.label}</span>{answered.applied > 1 && <span>· {answered.applied} payments</span>}
      {answered.undo && <button type="button" disabled={busy} aria-label={`Undo: ${question.title}`} onClick={() => answered.undo && undo(answered.undo)} className={quietAction}>Undo</button>}</p>
      : <div role="group" aria-label={question.title} className="flex flex-wrap gap-1.5">{question.options.map(({ value, label }, index) =>
        <button key={value} type="button" disabled={busy} onClick={() => choose(value, label)} className={index === 0 ? primaryButton : outlineButton}>{label}</button>)}</div>}
  </li>;
}
export function Questions({ questions, locale, most = Infinity }: { questions: Question[]; locale: string; most?: number }) {
  const [answered, setAnswered] = useState<Answered[]>([]);
  const open = questions.filter(question => !answered.some(item => item.question.key === question.key)), shown = [...answered.map(item => item.question), ...open.slice(0, most)];
  if (!shown.length) return null;
  return <Section title={open.length ? open.length === 1 ? "1 question" : `${open.length} questions` : "Answered"}>
    <ul data-review className="divide-y divide-border">{shown.map(question => <QuestionRow key={question.key} question={question} locale={locale} answered={answered.find(item => item.question.key === question.key)}
      onAnswer={item => setAnswered(current => [...current, item])} onUndone={() => setAnswered(current => current.filter(item => item.question.key !== question.key))} />)}</ul>
    {open.length > most && <Link href="/inbox" className={`${quietAction} -ml-2`}>{open.length - most} more in Inbox</Link>}
  </Section>;
}

type TradeProposal = Pick<ChatProposal, "id" | "title" | "detail" | "status"> & Partial<ChatProposal> & { trade: TradeReview };
function useSecondsLeft(expiresAt: string | null) {
  const now = useNow(1000, !!expiresAt);
  return expiresAt ? Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000)) : null;
}
function TradeCard({ id, proposal, locale = "en-GB", onChange }: { id: string; proposal: TradeProposal; locale?: string; onChange: (next: TradeProposal) => void }) {
  const [error, setError] = useState<string>();
  const [pending, start] = useBusy();
  const { trade } = proposal;
  const seconds = useSecondsLeft(trade.expiresAt);
  const { money, dateTime } = displayFormat(locale, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const amount = (minor: string | null) => minor === null ? "—" : money(minor, trade.currencyCode);
  const expired = seconds === 0;
  const open = proposal.status === "proposed" || proposal.status === "failed";
  const verb = trade.action === "buy" ? "Buy" : trade.action === "sell" ? "Sell" : "Cancel order";
  const decide = (decision: "accept" | "reject") => start(async () => {
    setError(undefined);
    try {
      const [outcome] = await decideAgentProposals([id], decision);
      if (outcome.status === "unknown") onChange({ ...proposal, status: "applying", result: { error: outcome.error, unknown: true } });
      else if (outcome.error) { setError(outcome.error); onChange({ ...proposal, status: "failed" }); }
      else onChange({ ...proposal, status: decision === "accept" ? "accepted" : "rejected" });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not reach Moneo. Nothing was sent."); }
  });
  const tone = trade.action === "buy" ? "bg-success-soft text-success" : trade.action === "sell" ? "bg-danger-soft text-danger" : "bg-muted text-foreground";
  const clock = seconds === null ? null : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const figures: [string, string][] = trade.action === "cancel"
    ? [["Shares", trade.shares ?? "—"], ["Limit", amount(trade.limitPriceMinor)], ["Status", (trade.status ?? "").toLowerCase() || "—"]]
    : [["Shares", trade.shares ?? "—"], [trade.orderType === "limit" ? "Limit price" : "Price", amount(trade.orderType === "limit" ? trade.limitPriceMinor : trade.estimatePriceMinor)],
      ["Estimated total", amount(trade.estimatedTotalMinor)], ["Order cost", amount(trade.entryCostMinor)]];

  return <section aria-label={`${verb} card`} className="my-3 rounded-2xl border border-border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{trade.action === "cancel" ? "Cancel order" : `${verb} · ${trade.orderType === "limit" ? "limit" : "market"}`}</span>
      {open && clock !== null && <span role="timer" aria-live="off" className={`text-xs tabular-nums ${expired ? "text-danger" : seconds! < 60 ? "text-warning" : "text-muted-foreground"}`}>{expired ? "Preview expired" : `Valid for ${clock}`}</span>}
    </div>
    <p className="mt-2 font-medium">{trade.name}</p>
    {trade.isin && <p className="text-xs text-muted-foreground">{trade.isin}{trade.venue ? ` · ${trade.venue}` : ""}</p>}
    <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{figures.map(([label, value]) =>
      <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="tabular-nums">{value}</dd></div>)}</dl>
    {trade.quote && <p className="mt-2 text-xs text-muted-foreground">Bid {amount(trade.quote.bidMinor)} · ask {amount(trade.quote.askMinor)}{trade.quote.at ? ` · quoted ${dateTime(trade.quote.at)}` : ""}{trade.quote.outdated ? " · market closed, the price can differ when it opens" : ""}</p>}
    {trade.wholePosition && <p className="mt-2 text-sm text-warning">This sells your whole position.</p>}
    {trade.warnings.length > 0 && <ul className="mt-2 space-y-1 text-sm text-warning">{trade.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
    {trade.review && <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted-foreground hover:text-foreground">Scalable&apos;s full review</summary>
      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-background p-3 font-sans text-xs">{trade.review}</pre>
      {trade.kid && <a href={trade.kid.url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-brand underline">{trade.kid.label}</a>}
    </details>}
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    {open ? <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" aria-label={`${verb}: ${proposal.title}`} disabled={pending || expired} onClick={() => decide("accept")}
        className={primaryButton}>{pending ? "Sending…" : verb}</button>
      <button type="button" aria-label={`Dismiss: ${proposal.title}`} disabled={pending} onClick={() => decide("reject")} className={ghostButton}>Dismiss</button>
      {trade.brokerUrl && <a href={trade.brokerUrl} target="_blank" rel="noreferrer" className="min-h-9 content-center px-1 text-sm text-muted-foreground underline hover:text-foreground">Open in Scalable</a>}
      {expired && <p className="w-full text-sm text-muted-foreground">Ask again for a fresh preview; nothing was sent.</p>}
    </div> : <p role="status" className="mt-2 text-sm">{proposal.status === "accepted"
      ? <>{trade.action === "cancel" ? "Cancellation sent to Scalable." : "Order sent to Scalable."}{proposal.result?.reference ? ` Reference ${proposal.result.reference}.` : ""} <Link href="/money/wealth" className="underline">Wealth</Link> shows it after the next sync.</>
      : proposal.status === "applying" ? <span className="text-warning">{proposal.result?.unknown ? proposal.result.error : "Sending to Scalable…"}</span>
      : "Dismissed. Nothing was sent."}</p>}
  </section>;
}
