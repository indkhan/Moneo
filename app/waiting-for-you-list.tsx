"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { IouCard } from "@/components/iou-card";
import type { OpenProposal } from "@/lib/ai/open-proposals";
import type { HomeReview } from "@/lib/ai/home-review";
import { useBusy } from "@/components/use-busy";
import { decideAgentProposals } from "@/lib/ai/agent-actions";
import { FindingsSheet, RecurringSheet, SummaryCard, UncategorizedSheet } from "./home-review";

const FILTERS = [["loans", "Loans"], ["transactions", "Transactions"], ["balances", "Balances"], ["organize", "Labels"]] as const;
type Filter = (typeof FILTERS)[number][0];
const filterOf = (kind: string): Filter =>
  kind.startsWith("iou_") ? "loans"
  : kind === "transaction_create" || kind === "shared_split" || kind === "own_transfer" || kind === "cash_withdrawal" ? "transactions"
  : kind === "organize_answer" ? "organize"
  : "balances";
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const VISIBLE = 3;

export function groupRepeats(proposals: OpenProposal[]) {
  const groups = new Map<string, OpenProposal[]>();
  for (const proposal of proposals) {
    const key = proposal.kind === "transaction_create" ? `${proposal.title}|${proposal.detail}` : proposal.id;
    groups.set(key, [...(groups.get(key) ?? []), proposal]);
  }
  return [...groups.values()];
}

function RepeatGroup({ proposals, locale, onDecided }: { proposals: OpenProposal[]; locale?: string; onDecided?: (proposal: OpenProposal, undone?: boolean) => void }) {
  const [pending, start] = useBusy();
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState<string>();
  if (dismissed) return <p role="status" className="my-3 text-sm text-muted-foreground">Dismissed {proposals.length} similar items.</p>;
  const dismiss = () => start(async () => {
    setError(undefined);
    try {
      const outcomes = await decideAgentProposals(proposals.map(proposal => proposal.id), "reject");
      const failed = outcomes.find(outcome => outcome.error);
      if (failed) setError(failed.error); else setDismissed(true);
    } catch { setError("Could not dismiss these. Try again."); }
  });
  return <details aria-label="Similar proposals" className="my-3 rounded-xl border border-ai-border bg-ai-soft/40 p-4">
    <summary className="cursor-pointer font-medium">{proposals.length} similar: {proposals[0].title}</summary>
    <p className="mt-2 text-sm text-muted-foreground">Add only the ones that actually happened.</p>
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    <button type="button" disabled={pending} onClick={dismiss} className="mt-2 min-h-9 rounded-lg border border-border px-4 text-sm hover:bg-muted disabled:opacity-50">Dismiss all {proposals.length}</button>
    {proposals.map(proposal => <IouCard key={proposal.id} id={proposal.id} initial={proposal} locale={locale} onDecided={(_id, undone) => onDecided?.(proposal, undone)} />)}
  </details>;
}

export function WaitingForYouList({ proposals: all, review = { uncategorized: 0, findings: [] }, locale }: { proposals: OpenProposal[]; review?: HomeReview; locale?: string }) {
  const [filter, setFilter] = useState<Filter>();
  const [expanded, setExpanded] = useState(false);
  const [kept, setKept] = useState<OpenProposal[]>([]);
  const rememberDecided = (proposal: OpenProposal, undone?: boolean) => setKept(current => {
    if (undone) return current.filter(item => item.id !== proposal.id);
    return current.some(item => item.id === proposal.id) ? current : [...current, proposal];
  });
  const recurring = all.filter(proposal => proposal.kind === "recurring_edit");
  const openProposals = all.filter(proposal => proposal.kind !== "recurring_edit");
  const proposals = [...openProposals, ...kept.filter(item => !openProposals.some(open => open.id === item.id))];
  const present = FILTERS.filter(([key]) => openProposals.some(proposal => filterOf(proposal.kind) === key));
  const activeFilter = filter && present.length > 1 && present.some(([key]) => key === filter) ? filter : undefined;
  const openIds = new Set(openProposals.map(proposal => proposal.id));
  const entries: { key: string; filter?: Filter; active: boolean; node: React.ReactNode }[] = [
    ...review.uncategorized > 0 ? [{ key: "uncategorized", active: true, node: <SummaryCard title={`${plural(review.uncategorized, "transaction needs", "transactions need")} a category`} detail="Grouped by merchant." revision={`u:${review.uncategorized}`}><UncategorizedSheet total={review.uncategorized} locale={locale} /></SummaryCard> }] : [],
    ...recurring.length > 0 ? [{ key: "recurring", active: true, node: <SummaryCard title={`${plural(recurring.length, "recurring payment", "recurring payments")} to review`} detail="Repeating bills and price changes." revision={`r:${recurring.map(item => item.id).join(",")}`}><RecurringSheet proposals={recurring} locale={locale} /></SummaryCard> }] : [],
    ...review.findings.length > 0 ? [{ key: "findings", active: true, node: <SummaryCard title={`${plural(review.findings.length, "thing looks", "things look")} off`} detail="Duplicates, fees and unusual charges." revision={`f:${review.findings.map(item => item.ids[0]).join(",")}`}><FindingsSheet findings={review.findings} locale={locale} /></SummaryCard> }] : [],
    ...groupRepeats(proposals).map(group => ({
      key: group[0].id,
      filter: filterOf(group[0].kind),
      active: group.some(item => openIds.has(item.id)),
      node: group.length === 1
        ? <IouCard id={group[0].id} initial={group[0]} locale={locale} onDecided={(_id, undone) => rememberDecided(group[0], undone)} />
        : <RepeatGroup proposals={group} locale={locale} onDecided={rememberDecided} />,
    })),
  ];
  const count = activeFilter ? entries.filter(entry => entry.active && entry.filter === activeFilter).length : entries.filter(entry => entry.active).length;
  const chip = (active: boolean) => `h-11 rounded-full border px-3.5 lg:h-9 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ai ${active ? "border-foreground bg-foreground text-background" : "border-input text-muted-foreground hover:bg-muted hover:text-foreground"}`;
  return <details open aria-label="Waiting for you" className="group">
    <summary className="-mx-1 flex min-h-11 cursor-pointer list-none items-center gap-2.5 rounded-lg px-1 focus-visible:outline-2 focus-visible:outline-ai [&::-webkit-details-marker]:hidden">
      <span className="font-display text-lg font-semibold">Waiting for you</span>
      <span className="rounded-full bg-ai-soft px-2 py-0.5 text-xs font-medium text-ai tabular-nums">{count}<span className="sr-only"> {count === 1 ? "decision" : "decisions"}</span></span>
      <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-not-open:-rotate-90" aria-hidden="true" />
    </summary>
    {present.length > 1 && <div role="group" aria-label="Show" className="mt-2 flex flex-wrap gap-1.5">
      <button type="button" aria-pressed={!activeFilter} onClick={() => setFilter(undefined)} className={chip(!activeFilter)}>All</button>
      {present.map(([key, label]) => <button key={key} type="button" aria-pressed={activeFilter === key} onClick={() => setFilter(key)} className={chip(activeFilter === key)}>{label}</button>)}
    </div>}
    {entries.map((entry, index) => <div key={entry.key} hidden={activeFilter ? entry.filter !== activeFilter : !expanded && index >= VISIBLE}>{entry.node}</div>)}
    {!activeFilter && entries.length > VISIBLE && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(open => !open)} className="mt-1 min-h-11 text-sm font-medium text-ai underline-offset-2 hover:underline lg:min-h-9">{expanded ? "Show fewer" : `View all ${entries.length}`}</button>}
  </details>;
}
