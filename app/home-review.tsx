"use client";

import { createContext, startTransition, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useBusy } from "@/components/use-busy";
import { CategoryCombobox, resolveCategory } from "@/components/category-combobox";
import Link from "next/link";
import { ChevronRight, X } from "lucide-react";
import { RecurringCards } from "@/app/money/recurring/cards";
import { decideAgentProposals } from "@/lib/ai/agent-actions";
import { displayFormat } from "@/lib/display-format";
import { categorizeGroups, loadUncategorizedGroups, refreshAfterReview, skipUncategorized } from "./home-review-actions";
import type { UncategorizedGroup } from "@/lib/import/uncategorized-groups";
import type { OpenProposal } from "@/lib/ai/open-proposals";
import type { HomeFinding } from "@/lib/ai/home-review";

const primary = "min-h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50";
const secondary = "min-h-9 rounded-lg border border-border px-4 text-sm hover:bg-muted disabled:opacity-50";

const Cleared = createContext<(cleared: boolean) => void>(() => {});
const CloseDialog = createContext<() => void>(() => {});

export function SummaryCard({ title, detail, revision = "", children }: { title: string; detail: string; revision?: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [clearedRevision, setClearedRevision] = useState<string | null>(null);
  const cleared = clearedRevision === revision && clearedRevision !== null;
  const reportCleared = useCallback((value: boolean) => setClearedRevision(value ? revision : null), [revision]);
  const close = useCallback(() => dialog.current?.close(), []);
  useEffect(() => {
    const element = dialog.current;
    if (open && element && !element.open) element.showModal();
  }, [open]);
  if (cleared && !open) return null;
  return <Cleared.Provider value={reportCleared}><CloseDialog.Provider value={close}><section aria-label={title} className="my-3 flex flex-wrap items-center gap-3 rounded-xl border border-ai-border bg-ai-soft p-4">
    <div className="min-w-0 flex-1"><p className="font-medium">{title}</p><p className="mt-0.5 text-sm text-muted-foreground">{detail}</p></div>
    <button type="button" aria-label={`Review: ${title}`} onClick={() => setOpen(true)} className={`${primary} inline-flex items-center gap-1`}>Review<ChevronRight className="size-4" aria-hidden="true" /></button>
    {open && <dialog ref={dialog} aria-label={title} onClose={() => { setOpen(false); startTransition(refreshAfterReview); }}
      onClick={event => { if (event.target === dialog.current) close(); }}
      className="m-auto mb-0 w-full max-w-3xl overflow-hidden rounded-t-2xl border border-border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50 open:flex open:max-h-[88dvh] open:flex-col sm:mb-auto sm:rounded-2xl">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-5 py-4 sm:px-6">
        <h2 className="min-w-0 font-display text-lg font-semibold leading-snug">{title}</h2>
        <button type="button" onClick={close} aria-label="Close" className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-4" aria-hidden="true" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 sm:py-5">{children}</div>
    </dialog>}
  </section></CloseDialog.Provider></Cleared.Provider>;
}

function useReportCleared(cleared: boolean) {
  const report = useContext(Cleared);
  useEffect(() => { report(cleared); }, [report, cleared]);
}

function useDecide() {
  const [pending, start] = useBusy();
  const [error, setError] = useState<string>();
  const run = (work: () => Promise<string | void>) => start(async () => {
    setError(undefined);
    try { const failed = await work(); if (failed) setError(failed); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save"); }
  });
  return { pending, error, run };
}

export function RecurringSheet({ proposals, locale }: { proposals: OpenProposal[]; locale?: string }) {
  const close = useContext(CloseDialog);
  const [decided, setDecided] = useState<Set<string>>(new Set());
  const onDecided = (id: string, undone?: boolean) => setDecided(current => { const next = new Set(current); if (undone) next.delete(id); else next.add(id); return next; });
  const cleared = proposals.every(item => decided.has(item.id));
  useReportCleared(cleared);
  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">Confirmed payments are added to your forecast.</p>
    <RecurringCards cards={proposals} deferRefresh locale={locale} onDecided={onDecided} onNavigate={close} />
    {cleared && <div role="status" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-sm">
      <span>All reviewed.</span>
      <button type="button" onClick={close} className={secondary}>Done</button>
    </div>}
  </div>;
}

const DECIDE_BATCH = 100;

export function FindingsSheet({ findings, locale = "en-GB" }: { findings: HomeFinding[]; locale?: string }) {
  const close = useContext(CloseDialog);
  const { date, money } = displayFormat(locale);
  const { pending, error, run } = useDecide();
  const [cleared, setCleared] = useState<Set<string>>(new Set());
  const dismiss = (items: HomeFinding[]) => run(async () => {
    const keys = items.map(item => item.ids[0]);
    const restore = (failed: string[]) => setCleared(current => new Set([...current].filter(key => !failed.includes(key))));
    setCleared(current => new Set([...current, ...keys]));
    const allIds = [...new Set(items.flatMap(item => item.ids))];
    const failedIds = new Set<string>();
    let firstError: string | undefined;
    try {
      for (let offset = 0; offset < allIds.length; offset += DECIDE_BATCH) {
        const outcomes = await decideAgentProposals(allIds.slice(offset, offset + DECIDE_BATCH), "reject", undefined, true);
        for (const outcome of outcomes) {
          if (outcome.error) {
            failedIds.add(outcome.id);
            firstError ??= outcome.error;
          }
        }
      }
      if (failedIds.size) restore(items.filter(item => item.ids.some(id => failedIds.has(id))).map(item => item.ids[0]));
      return firstError;
    } catch (cause) { restore(keys); throw cause; }
  });
  const left = findings.filter(item => !cleared.has(item.ids[0]));
  useReportCleared(!left.length);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">Check anything unexpected, or mark it fine.</p>
      {left.length > 1 && <button type="button" disabled={pending} className={secondary} onClick={() => dismiss(left)}>All fine</button>}
    </div>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {left.length > 0 && <ul className="space-y-3">{left.map(item => <li key={item.ids[0]} className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium leading-snug">{item.title}</p>
          {item.detail && <p className="mt-1 text-sm text-muted-foreground">{item.detail}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {item.href && <Link href={item.href} onClick={close} className={secondary + " inline-flex items-center"}>Open</Link>}
          <button type="button" disabled={pending} className={secondary} onClick={() => dismiss([item])}>It&apos;s fine</button>
        </div>
      </div>
      {item.transactions.length > 0 && <details className="mt-3 text-sm text-muted-foreground"><summary className="cursor-pointer hover:text-foreground">Show {item.transactions.length === 1 ? "transaction" : `${item.transactions.length} transactions`}</summary>
        <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-background">{item.transactions.map(row => <li key={row.id}>
          <Link href={`/money/transactions?transaction=${row.id}`} onClick={close} className="flex items-baseline gap-3 px-3 py-2 hover:bg-muted">
            <span className="shrink-0 font-mono text-xs">{date(row.date)}</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{row.description}</span>
            <span className="shrink-0 font-mono text-foreground">{money(row.amountMinor, row.currency)}</span></Link></li>)}</ul></details>}
    </li>)}</ul>}
    {!left.length && <div role="status" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-sm">
      <span>All clear.</span>
      <button type="button" onClick={close} className={secondary}>Done</button>
    </div>}
  </div>;
}

const CALL_GROUPS = 30;
const MAX_ROWS_PER_GROUP = 1000;

export function UncategorizedSheet({ total, locale = "en-GB" }: { total: number; locale?: string }) {
  const close = useContext(CloseDialog);
  const { date, money } = displayFormat(locale);
  const [data, setData] = useState<Awaited<ReturnType<typeof loadUncategorizedGroups>>>();
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [done, setDone] = useState<Record<string, string>>({});
  const [skippedAll, setSkippedAll] = useState(false);
  const [editing, setEditing] = useState<Set<string>>(new Set());
  const [fresh, setFresh] = useState<Record<string, UncategorizedGroup["rows"]>>({});
  const [everything, setEverything] = useState("");
  const [remember, setRemember] = useState(false);
  const { pending, error, run } = useDecide();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    loadUncategorizedGroups().then(
      next => { if (!cancelled) setData(next); },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [attempt]);
  const allCategorized = !!data && data.groups.every(group => done[group.key] && done[group.key] !== "Skipped");
  useReportCleared(skippedAll || allCategorized);
  if (failed) return <p role="alert" className="text-sm text-danger">Could not load these {total} transactions. <button type="button" onClick={() => { setFailed(false); setAttempt(count => count + 1); }} className="underline">Try again</button></p>;
  if (!data) return <p role="status" className="text-sm text-muted-foreground">Grouping {total} transactions…</p>;
  if (!data.groups.length) return <div role="status" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-sm">
    <span>All transactions are categorized.</span>
    <button type="button" onClick={close} className={secondary}>Done</button>
  </div>;
  const typed = (group: UncategorizedGroup) => chosen[group.key] ?? data.categories.find(category => category.id === group.suggested)?.name ?? "";
  const resolve = (text: string) => resolveCategory(data.categories, text, true);
  const apply = (groups: UncategorizedGroup[], override?: string) => run(async () => {
    const before = done;
    const settled = new Set<string>();
    const outcome = (count: number) => `${count} categorized${remember ? " · rule saved" : ""}`;
    const revert = () => setDone(current => {
      const next = { ...current };
      for (const group of groups) if (!settled.has(group.key)) { if (before[group.key]) next[group.key] = before[group.key]; else delete next[group.key]; }
      return next;
    });
    setSkippedAll(false);
    setDone(current => ({ ...current, ...Object.fromEntries(groups.map(group => [group.key, outcome(group.count)])) }));
    let firstError: string | undefined;
    try {
      const chunks: { group: UncategorizedGroup; rows: UncategorizedGroup["rows"]; sliceIndex: number; totalSlices: number }[] = [];
      for (const group of groups) {
        const sourceRows = fresh[group.key] ?? group.rows;
        const totalSlices = Math.max(1, Math.ceil(sourceRows.length / MAX_ROWS_PER_GROUP));
        for (let offset = 0, sliceIndex = 0; offset < sourceRows.length; offset += MAX_ROWS_PER_GROUP, sliceIndex++) {
          chunks.push({ group, rows: sourceRows.slice(offset, offset + MAX_ROWS_PER_GROUP), sliceIndex, totalSlices });
        }
      }
      const counts = new Map<string, number>();
      const collectedRows = new Map<string, UncategorizedGroup["rows"]>();
      for (let offset = 0; offset < chunks.length && !firstError; offset += CALL_GROUPS) {
        const batch = chunks.slice(offset, offset + CALL_GROUPS);
        const inputs = batch.map(({ group, rows }) => ({
          rows, key: group.key,
          ...(choice => choice && "id" in choice ? { categoryId: choice.id } : { newCategory: choice?.name })(resolve(override ?? typed(group))),
        }));
        const result = await categorizeGroups(inputs, remember);
        if (result.categories.length) {
          setData(current => {
            if (!current) return current;
            const known = new Set(current.categories.map(category => category.id));
            const added = result.categories.filter(category => !known.has(category.id));
            return added.length ? { ...current, categories: [...current.categories, ...added].sort((a, b) => a.name.localeCompare(b.name)) } : current;
          });
        }
        for (const item of batch) {
          const updated = result.rows[item.group.key];
          if (updated?.length) collectedRows.set(item.group.key, [...(collectedRows.get(item.group.key) ?? []), ...updated]);
          if (item.group.key in result.applied) {
            const nextCount = (counts.get(item.group.key) ?? 0) + result.applied[item.group.key];
            counts.set(item.group.key, nextCount);
            if (item.sliceIndex === item.totalSlices - 1) {
              settled.add(item.group.key);
              setDone(current => ({ ...current, [item.group.key]: outcome(nextCount) }));
              setChosen(current => ({ ...current, [item.group.key]: override ?? typed(item.group) }));
              setEditing(current => new Set([...current].filter(key => key !== item.group.key)));
            }
          }
        }
        if (collectedRows.size) setFresh(current => ({ ...current, ...Object.fromEntries(collectedRows) }));
        firstError = result.error;
      }
    } catch (cause) { revert(); throw cause; }
    revert();
    return firstError;
  });
  const open = data.groups.filter(group => !done[group.key]);
  const openTransactions = open.reduce((sum, group) => sum + group.count, 0);
  const suggested = open.filter(group => { const choice = resolve(typed(group)); return !!group.suggested && !!choice && "id" in choice && choice.id === group.suggested; });
  const skip = (groups: UncategorizedGroup[]) => setDone(current => ({ ...current, ...Object.fromEntries(groups.map(group => [group.key, "Skipped"])) }));
  const skipAll = () => run(async () => {
    const failedSkip = await skipUncategorized();
    if (!failedSkip) {
      skip(open);
      setSkippedAll(true);
    }
    return failedSkip;
  });
  const reopen = (key: string) => setEditing(current => new Set(current).add(key));
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2.5">
      {suggested.length > 0 && <button type="button" disabled={pending} className={primary} onClick={() => apply(suggested)}>Apply {suggested.length} suggested</button>}
      <label className="mr-auto flex cursor-pointer items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <input type="checkbox" className="size-4" checked={remember} disabled={pending} onChange={event => setRemember(event.target.checked)} />
        Remember for future payments
      </label>
      {!allCategorized && !skippedAll && <button type="button" disabled={pending} className={secondary} onClick={skipAll}>Skip all</button>}
    </div>
    {open.length > 1 && <details className="rounded-xl border border-border bg-card px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">Set one category for all {openTransactions} remaining</summary>
      <div role="group" aria-label="Everything left" className="mt-3 flex flex-wrap items-center gap-2">
        <CategoryCombobox label="Category for everything left" options={data.categories} value={everything} allowCreate placeholder="Choose a category" disabled={pending} onChange={setEverything} className="w-full sm:w-64" />
        <button type="button" disabled={pending || !resolve(everything)} className={primary} onClick={() => apply(open, everything)}>Apply to all {openTransactions}</button>
      </div>
    </details>}
    {skippedAll && <div role="status" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-sm">
      <span>Skipped for now. New uncategorized transactions will appear here.</span>
      <button type="button" onClick={close} className={secondary}>Done</button>
    </div>}
    {allCategorized && <div role="status" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-sm">
      <span>All transactions are categorized.</span>
      <button type="button" onClick={close} className={secondary}>Done</button>
    </div>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <ul className="space-y-3">{data.groups.map(group => <li key={group.key} className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="break-words font-medium leading-snug">{group.label}</p>
          <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer hover:text-foreground">{group.count} {group.count === 1 ? "transaction" : "transactions"}{group.suggested ? " · suggested" : ""}</summary>
            <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-background">{group.recent.map(row => <li key={row.id}>
              <Link href={`/money/transactions?transaction=${row.id}`} onClick={close} className="flex items-baseline gap-3 px-3 py-2 hover:bg-muted">
                <span className="flex-1 font-mono">{date(row.date)}</span>
                <span className="shrink-0 font-mono text-foreground">{money(row.amountMinor, row.currency)}</span></Link></li>)}</ul>
            {group.count > group.recent.length && <p className="mt-1.5">+{group.count - group.recent.length} more</p>}
          </details>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {done[group.key] && !editing.has(group.key) ? <>
          <p role="status" className="mr-auto text-sm text-muted-foreground">{done[group.key]}{done[group.key] !== "Skipped" && chosen[group.key] ? ` as ${chosen[group.key]}` : ""}</p>
          <button type="button" disabled={pending} className={secondary} onClick={() => reopen(group.key)}>{done[group.key] === "Skipped" ? "Categorize" : "Change"}</button>
        </> : <>
          <CategoryCombobox label={`Category for ${group.label}`} options={data.categories} value={typed(group)} allowCreate placeholder="Choose or create category" disabled={pending}
            onChange={text => setChosen(current => ({ ...current, [group.key]: text }))} className="min-w-44 flex-1 sm:max-w-64" />
          <button type="button" disabled={pending || !resolve(typed(group))} className={primary} onClick={() => apply([group])}>Apply</button>
          {!done[group.key] && <button type="button" disabled={pending} className={secondary} onClick={() => skip([group])}>Skip</button>}
        </>}
      </div>
    </li>)}</ul>
  </div>;
}
