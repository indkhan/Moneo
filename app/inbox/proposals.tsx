"use client";

import { useState } from "react";
import { RecurringCards } from "@/app/money/recurring/cards";
import { IouCard } from "@/components/iou-card";
import { Section, quietAction } from "@/components/ui/page";
import { useBusy } from "@/components/use-busy";
import { decideAgentProposals } from "@/lib/ai/agent-actions";
import type { OpenProposal } from "@/lib/ai/open-proposals";
import { groupRepeats } from "./group-repeats";

function Repeats({ proposals, locale, onDecided }: { proposals: OpenProposal[]; locale: string; onDecided: (proposal: OpenProposal, undone?: boolean) => void }) {
  const [pending, start] = useBusy();
  const [error, setError] = useState<string>();
  const dismiss = () => start(async () => {
    setError(undefined);
    try { setError((await decideAgentProposals(proposals.map(proposal => proposal.id), "reject")).find(outcome => outcome.error)?.error); }
    catch { setError("Could not dismiss these. Try again."); }
  });
  return <details aria-label="Similar proposals" className="py-3 text-sm">
    <summary className="cursor-pointer font-medium">{proposals[0]?.title} <span className="font-normal text-muted-foreground">×{proposals.length}</span></summary>
    {error && <p role="alert" className="mt-2 text-danger">{error}</p>}
    <button type="button" disabled={pending} onClick={dismiss} className={`${quietAction} -ml-2 mt-1`}>Dismiss all {proposals.length}</button>
    {proposals.map(proposal => <IouCard key={proposal.id} id={proposal.id} initial={proposal} locale={locale} onDecided={(_id, undone) => onDecided(proposal, undone)} />)}
  </details>;
}

export function Proposals({ proposals: open, locale }: { proposals: OpenProposal[]; locale: string }) {
  const [kept, setKept] = useState<OpenProposal[]>([]);
  const remember = (proposal: OpenProposal, undone?: boolean) => setKept(current => undone ? current.filter(item => item.id !== proposal.id) : [...current.filter(item => item.id !== proposal.id), proposal]);
  const all = [...open, ...kept.filter(item => !open.some(proposal => proposal.id === item.id))];
  const bills = all.filter(proposal => proposal.kind === "recurring_edit"), others = groupRepeats(all.filter(proposal => proposal.kind !== "recurring_edit"));
  return <>
    {others.length > 0 && <Section title="Confirm"><div data-flat className="divide-y divide-border">{others.map(group => {
      const [first] = group;
      if (!first) return null;
      return group.length === 1 ? <IouCard key={first.id} id={first.id} initial={first} locale={locale} onDecided={(_id, undone) => remember(first, undone)} /> : <Repeats key={first.id} proposals={group} locale={locale} onDecided={remember} />;
    })}</div></Section>}
    {bills.length > 0 && <Section title="Regular payments?"><div data-flat><RecurringCards cards={bills} locale={locale} onDecided={(id, undone) => { const card = bills.find(item => item.id === id); if (card) remember(card, undone); }} /></div></Section>}
  </>;
}
