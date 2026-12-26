"use client";

import { useEffect, useState } from "react";
import { useBusy } from "@/components/use-busy";
import Link from "next/link";
import { decideAgentProposals, reopenProposal } from "@/lib/ai/agent-actions";
import { loadIouProposal, type ChatProposal } from "@/lib/ai/agent-actions";
import { displayFormat } from "@/lib/display-format";
import { control, outlineButton, primaryButton, quietLink } from "@/components/form-styles";
import { decisionBody, decisionCard, evidenceLink, evidenceSummary } from "@/components/ui/decision";
import { TradeCard } from "@/components/trade-card";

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
