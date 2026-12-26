"use client";

import { Check, ChevronDown, X } from "lucide-react";
import Link from "next/link";
import { startTransition, useState } from "react";
import { resolveCategory, CategoryPicker } from "@/components/ui/drawer";
import { outlineButton, primaryButton } from "@/components/form-styles";
import { CategoryTile, iconButton, quietAction, Section } from "@/components/ui/page";
import { useBusy } from "@/components/app-shell";
import { displayFormat } from "@/lib/display-format";
import type { UncategorizedGroup } from "@/lib/import/organization";
import { cn } from "@/lib/utils";
import { categorizeGroups, refreshAfterReview, skippedUncategorized, skipUncategorized, undoCategorized, type loadUncategorizedGroups } from "./actions";
import { decideAgentProposals } from "@/lib/ai/agent-actions";
import type { HomeFinding, OpenProposal } from "@/lib/ai/open-proposals";
import { RecurringCards } from "@/app/money/recurring/cards";
import { IouCard } from "@/components/decision-card";

const CALL_GROUPS = 30, MAX_ROWS_PER_GROUP = 1000, FIRST_SHOWN = 8;
type Loaded = Awaited<ReturnType<typeof loadUncategorizedGroups>>;
export function Categorize({ initial, locale }: { initial: Loaded; locale: string }) {
  const { date, money } = displayFormat(locale);
  const [categories, setCategories] = useState(initial.categories);
  const [seen, setSeen] = useState(initial.groups);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [done, setDone] = useState<Record<string, "saved" | "skipped">>({});
  const [fresh, setFresh] = useState<Record<string, UncategorizedGroup["rows"]>>({});
  const [batches, setBatches] = useState<Record<string, string[]>>({});
  const [skipped, setSkipped] = useState<{ before: string | null; keys: string[] }>();
  const [remember, setRemember] = useState(false);
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, start] = useBusy();
  const nameOf = (group: UncategorizedGroup) => chosen[group.key] ?? categories.find(category => category.id === group.suggested)?.name ?? "";

  const apply = (groups: UncategorizedGroup[], names: Record<string, string>) => start(async () => {
    const before = done, settled = new Set<string>();
    setError(undefined);
    setChosen(current => ({ ...current, ...names }));
    setDone(current => ({ ...current, ...Object.fromEntries(groups.map(group => [group.key, "saved" as const])) }));
    const chunks = groups.flatMap(group => {
      const rows = fresh[group.key] ?? group.rows, slices = Math.max(1, Math.ceil(rows.length / MAX_ROWS_PER_GROUP));
      return Array.from({ length: slices }, (_, index) => ({ group, rows: rows.slice(index * MAX_ROWS_PER_GROUP, (index + 1) * MAX_ROWS_PER_GROUP), last: index === slices - 1 }));
    });
    let failed: string | undefined;
    try {
      for (let offset = 0; offset < chunks.length && !failed; offset += CALL_GROUPS) {
        const batch = chunks.slice(offset, offset + CALL_GROUPS);
        const result = await categorizeGroups(batch.map(({ group, rows }) => {
          const choice = resolveCategory(categories, names[group.key] ?? "", true);
          return { rows, key: group.key, ...(choice && "id" in choice ? { categoryId: choice.id } : { newCategory: choice?.name }) };
        }), remember);
        setCategories(current => [...current, ...result.categories.filter(category => !current.some(known => known.id === category.id))].sort((a, b) => a.name.localeCompare(b.name)));
        setBatches(current => ({ ...current, ...Object.fromEntries(Object.entries(result.batches).map(([key, made]) => [key, [...current[key] ?? [], ...made]])) }));
        setFresh(current => ({ ...current, ...Object.fromEntries(Object.entries(result.rows).filter(([, rows]) => rows.length)) }));
        for (const item of batch) if (item.last && item.group.key in result.applied) settled.add(item.group.key);
        failed = result.error;
      }
    } catch (cause) { failed = cause instanceof Error ? cause.message : "Could not save"; }
    const unsaved = groups.filter(group => !settled.has(group.key));
    if (unsaved.length) setDone(current => {
      const next = { ...current };
      for (const { key } of unsaved) { const previous = before[key]; if (previous) next[key] = previous; else delete next[key]; }
      return next;
    });
    setError(failed);
    startTransition(refreshAfterReview);
  });
  const forget = <T,>(all: Record<string, T>, key: string) => Object.fromEntries(Object.entries(all).filter(([name]) => name !== key));
  const undo = (key: string, made: string[]) => start(async () => {
    setError(undefined);
    const failed = await undoCategorized(made).catch(() => "Could not undo. Try again.");
    if (failed) { setError(failed); return; }
    setBatches(current => forget(current, key)); setFresh(current => forget(current, key)); setDone(current => forget(current, key)); setChosen(current => forget(current, key));
    startTransition(refreshAfterReview);
  });
  const skipAll = () => start(async () => {
    setError(undefined);
    try {
      const before = await skippedUncategorized(), failed = await skipUncategorized();
      if (failed) { setError(failed); return; }
      setSkipped({ before, keys: open.map(group => group.key) });
    } catch { setError("Could not save. Try again."); return; }
    setDone(current => ({ ...current, ...Object.fromEntries(open.map(group => [group.key, "skipped" as const])) }));
    startTransition(refreshAfterReview);
  });

  const unskip = ({ before, keys }: { before: string | null; keys: string[] }) => start(async () => {
    const failed = await skipUncategorized(before).catch(() => "Could not undo. Try again.");
    setError(failed);
    if (failed) return;
    setSkipped(undefined);
    setDone(current => Object.fromEntries(Object.entries(current).filter(([key, state]) => state !== "skipped" || !keys.includes(key))));
    startTransition(refreshAfterReview);
  });

  const arrived = initial.groups.filter(group => !seen.some(known => known.key === group.key));
  if (arrived.length) setSeen([...seen, ...arrived]);
  const waiting = new Map(initial.groups.map(group => [group.key, group]));
  const groups = seen.filter(group => done[group.key] || waiting.has(group.key)).map(group => waiting.get(group.key) ?? group);
  const open = groups.filter(group => !done[group.key]);
  const suggested = open.filter(nameOf), left = open.reduce((sum, group) => sum + group.count, 0);
  const visible = all ? groups : groups.slice(0, FIRST_SHOWN);
  if (!groups.length) return null;
  return <Section title="Categorize" action={skipped ? <button type="button" disabled={pending} onClick={() => unskip(skipped)} className={quietAction}>Undo skip</button> : open.length > 0 && <div className="flex items-center gap-1">
    <label className={`${quietAction} cursor-pointer`} title="Also categorize future payments like these"><input type="checkbox" checked={remember} disabled={pending} onChange={event => setRemember(event.target.checked)} className="size-3.5 accent-foreground" />Always</label>
    {open.length > 1 && <CategoryPicker value={null} options={categories} disabled={pending} label={`One category for all ${left} left`} onPick={name => apply(open, Object.fromEntries(open.map(group => [group.key, name])))} className={quietAction}>All {left} to…</CategoryPicker>}
    <button type="button" disabled={pending} onClick={skipAll} className={quietAction}>Skip all</button>
    {suggested.length > 1 && <button type="button" disabled={pending} onClick={() => apply(suggested, Object.fromEntries(suggested.map(group => [group.key, nameOf(group)])))} className={`${primaryButton} ml-1`}>Accept {suggested.length}</button>}
  </div>}>
    {error && <p role="alert" className="mb-2 text-sm text-danger">{error}</p>}
    <ul data-review className="divide-y divide-border">{visible.map(group => {
      const state = done[group.key], name = nameOf(group), currency = group.recent[0]?.currency, oneCurrency = group.count <= group.recent.length && group.recent.every(row => row.currency === currency);
      const total = group.recent.reduce((sum, row) => sum + BigInt(row.amountMinor), 0n);
      return <li key={group.key} className="flex min-h-14 items-center gap-3 py-2">
        <CategoryTile name={state === "skipped" ? null : name || null} className={cn("self-start", state && "opacity-50")} />
        <details className="min-w-0 flex-1"><summary className={cn("flex min-h-8 cursor-pointer list-none flex-wrap items-baseline gap-x-2 [&::-webkit-details-marker]:hidden", state && "text-muted-foreground")}><span className="max-w-full truncate text-sm font-medium leading-8">{group.label}</span>
          <span className="text-[13px] text-muted-foreground">{group.count > 1 ? `${group.count}×` : group.recent[0] && date(group.recent[0].date)}{oneCurrency && currency ? ` · ${money(total.toString(), currency)}` : ""}</span></summary>
          <ul className="pb-2">{group.recent.map(row => <li key={row.id}><Link href={`/money/transactions?transaction=${row.id}`} className="flex max-w-sm justify-between gap-4 rounded-md py-1 text-[13px] text-muted-foreground hover:text-foreground"><span>{date(row.date)}</span><span>{money(row.amountMinor, row.currency)}</span></Link></li>)}
            {group.count > group.recent.length && <li className="py-1 text-[13px] text-muted-foreground">+{group.count - group.recent.length} more</li>}</ul></details>
        {state && <span role="status" className="text-[13px] text-muted-foreground max-sm:sr-only">{state === "saved" ? "Saved" : "Skipped"}</span>}
        {state === "saved" && batches[group.key]?.length ? <button type="button" disabled={pending} aria-label={`Undo: ${group.label}`} onClick={() => undo(group.key, batches[group.key] ?? [])} className={quietAction}>Undo</button> : null}
        <CategoryPicker value={name || null} options={categories} disabled={pending} label={`Category for ${group.label}`} onPick={picked => { if (picked) apply([group], { [group.key]: picked }); }}
          className={cn(outlineButton, "max-w-44 shrink-0 justify-between lg:min-h-8", !name && "text-muted-foreground")}><span className="truncate">{name || "Choose"}</span><ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" /></CategoryPicker>
        {!state && <span className="flex w-17 shrink-0 justify-end gap-1">
          {name && <button type="button" disabled={pending} aria-label={`Accept ${name} for ${group.label}`} title="Accept" onClick={() => apply([group], { [group.key]: name })} className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 lg:size-8"><Check className="size-4" aria-hidden="true" /></button>}
          <button type="button" disabled={pending} aria-label={`Skip ${group.label}`} title="Skip" onClick={() => setDone(current => ({ ...current, [group.key]: "skipped" }))} className={iconButton}><X className="size-4" aria-hidden="true" /></button></span>}
      </li>;
    })}</ul>
    {groups.length > visible.length && <button type="button" onClick={() => setAll(true)} className={`${quietAction} mt-1`}>{groups.length - visible.length} more</button>}
  </Section>;
}

const DECIDE_BATCH = 100;
export function Findings({ findings, locale }: { findings: HomeFinding[]; locale: string }) {
  const { date, money } = displayFormat(locale);
  const [cleared, setCleared] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [pending, start] = useBusy();
  const keyOf = (item: HomeFinding) => item.ids[0] ?? item.title;
  const dismiss = (items: HomeFinding[]) => start(async () => {
    const keys = items.map(keyOf), ids = [...new Set(items.flatMap(item => item.ids))], failed = new Set<string>();
    let problem: string | undefined;
    setError(undefined);
    setCleared(current => [...current, ...keys]);
    try {
      for (let offset = 0; offset < ids.length; offset += DECIDE_BATCH) for (const outcome of await decideAgentProposals(ids.slice(offset, offset + DECIDE_BATCH), "reject")) if (outcome.error) { failed.add(outcome.id); problem ??= outcome.error; }
    } catch (cause) { ids.forEach(id => failed.add(id)); problem = cause instanceof Error ? cause.message : "Could not save"; }
    if (!failed.size) return;
    const back = items.filter(item => item.ids.some(id => failed.has(id))).map(keyOf);
    setCleared(current => current.filter(key => !back.includes(key)));
    setError(problem);
  });
  const left = findings.filter(item => !cleared.includes(keyOf(item)));
  if (!left.length) return null;
  return <Section title="Worth a look" action={left.length > 1 && <button type="button" disabled={pending} onClick={() => dismiss(left)} className={quietAction}>All fine</button>}>
    {error && <p role="alert" className="mb-2 text-sm text-danger">{error}</p>}
    <ul className="divide-y divide-border">{left.map(item => <li key={keyOf(item)} className="flex items-start gap-4 py-3">
      <div className="min-w-0 flex-1 text-sm"><p className="font-medium">{item.title}</p>{item.detail && <p className="mt-0.5 text-pretty text-muted-foreground">{item.detail}</p>}
        {item.transactions.length > 1 && <details className="mt-1 text-[13px] text-muted-foreground"><summary className="w-fit cursor-pointer hover:text-foreground">{item.transactions.length} transactions</summary>
          <ul className="mt-1">{item.transactions.map(row => <li key={row.id}><Link href={`/money/transactions?transaction=${row.id}`} className="flex max-w-lg gap-3 py-1 hover:text-foreground"><span className="w-24 shrink-0">{date(row.date)}</span><span className="min-w-0 flex-1 truncate">{row.description}</span><span>{money(row.amountMinor, row.currency)}</span></Link></li>)}</ul></details>}</div>
      {item.href && <Link href={item.href} className={`${outlineButton} lg:min-h-8`}>Open</Link>}
      <button type="button" disabled={pending} onClick={() => dismiss([item])} className={`${outlineButton} lg:min-h-8`}><Check className="size-4" aria-hidden="true" />Fine</button>
    </li>)}</ul>
  </Section>;
}

function groupRepeats(proposals: OpenProposal[]) {
  const groups = new Map<string, OpenProposal[]>();
  for (const proposal of proposals) {
    const key = proposal.kind === "transaction_create" ? `${proposal.title}|${proposal.detail}` : proposal.id;
    groups.set(key, [...(groups.get(key) ?? []), proposal]);
  }
  return [...groups.values()];
}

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
