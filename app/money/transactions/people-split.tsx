"use client";

import { startTransition, useState } from "react";
import { Plus, X } from "lucide-react";
import { SafeForm } from "@/components/safe-form";
import { splitTransactionSafely } from "./actions";
import { forgetPersonAccountSafely } from "../shared-expenses/actions";
import { parseManualAmount } from "@/lib/finance/transaction-input";
import { formatMoney as formatCurrency } from "@/lib/finance/format";
import type { ExpensePerson } from "@/lib/finance/shared-expense-types";
import { absMinor, buildPeopleSplit, type PeopleParticipant } from "../shared-expenses/share-view";
import { primaryButton } from "@/components/form-styles";
import { Avatar, ME_BAR, MeAvatar, ShareBar, personTone } from "../shared-expenses/people-ui";

const field = "h-10 min-w-0 rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand";
const iconButton = "inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand";

export function PeopleSplit({ id, version, amountMinor, currency, categories, query, requestId, locale, people, accounts, currentCategoryId }: {
  id: string; version: number; amountMinor: string; currency: string; categories: { id: string; name: string }[]; query: string; requestId: string; locale?: string;
  people: ExpensePerson[]; accounts: Record<string, string>; currentCategoryId: string | null;
}) {
  const money = (minor: bigint) => formatCurrency(minor, currency, locale);
  const [participants, setParticipants] = useState<PeopleParticipant[]>([]);
  const [draft, setDraft] = useState("");
  const [shareMode, setShareMode] = useState<"even" | "exact">("even");
  const [meCategoryId, setMeCategoryId] = useState(currentCategoryId ?? "");
  const [extraCategories, setExtraCategories] = useState<{ amount: string; categoryId: string | null }[]>([]);
  const [forgetError, setForgetError] = useState<string>();
  const total = absMinor(amountMinor);
  const forget = (personId: string) => startTransition(async () => {
    const form = new FormData();
    form.set("personId", personId);
    setForgetError((await forgetPersonAccountSafely({}, form)).error);
  });

  let built: ReturnType<typeof buildPeopleSplit> | null = null;
  let buildError: string | null = null;
  if (participants.length > 0) {
    try { built = buildPeopleSplit({ totalAbsMinor: total, currency, meCategoryId: meCategoryId || null, extraCategories, mode: shareMode, participants, people }); }
    catch (cause) { buildError = cause instanceof Error ? cause.message : "Check the amounts"; }
  }

  const typed = (value: string | undefined) => { try { return value?.trim() ? parseManualAmount(value.trim().replace(/^-/, ""), currency) : 0n; } catch { return 0n; } };
  const sharesMinor = (index: number) => built?.shares[index]?.amountMinor ?? (shareMode === "exact" ? typed(participants[index]?.amount) : 0n);
  const othersMinor = participants.reduce((sum, _, index) => sum + sharesMinor(index), 0n);
  const meMinor = built?.meMinor ?? total - othersMinor;
  const exactStarted = shareMode === "exact" && participants.some(participant => participant.amount?.trim());
  const showError = buildError !== null && (shareMode === "even" || exactStarted);
  const available = people.filter(person => !participants.some(participant => participant.personId === person.id) && person.name.toLowerCase().includes(draft.trim().toLowerCase()));
  const canAddLine = participants.length + extraCategories.length < 19;

  const add = (name: string) => {
    const clean = name.trim();
    if (!clean || !canAddLine) return;
    const saved = people.find(person => person.name.trim().toLowerCase() === clean.toLowerCase());
    const key = (saved?.name ?? clean).toLowerCase();
    if (participants.some(participant => (participant.personId ? people.find(person => person.id === participant.personId)?.name ?? participant.name : participant.name).toLowerCase() === key)) { setDraft(""); return; }
    setParticipants([...participants, { name: saved?.name ?? clean, personId: saved?.id ?? null }]);
    setDraft("");
  };
  const patch = (index: number, change: Partial<PeopleParticipant>) => setParticipants(participants.map((row, i) => i === index ? { ...row, ...change } : row));
  const label = participants.length === 1 ? `Split with ${participants[0]?.name}` : `Split with ${participants.length} people`;
  const categoryOptions = <><option value="">Uncategorized</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</>;

  return <SafeForm action={splitTransactionSafely} className="flex flex-col gap-4">
    <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="query" value={query} />
    <input type="hidden" name="children" value={JSON.stringify(built?.children ?? [])} /><input type="hidden" name="confirmed" value="true" />

    <div className="flex items-end justify-between gap-3">
      <div>
        <p className="text-xs text-muted-foreground">Total</p>
        <p className="font-mono text-xl font-semibold tabular-nums">{money(total)}</p>
      </div>
      <div role="radiogroup" aria-label="How to share" className="inline-flex rounded-lg bg-muted p-0.5 text-sm">
        {([["even", "Even"], ["exact", "Exact"]] as const).map(([value, text]) => <label key={value} className={`inline-flex min-h-9 cursor-pointer items-center rounded-md px-3 font-medium has-focus-visible:outline-2 has-focus-visible:outline-brand ${shareMode === value ? "bg-card shadow-sm" : "text-muted-foreground"}`}>
          <input type="radio" name={`share-mode-${id}`} value={value} checked={shareMode === value} onChange={() => setShareMode(value)} className="sr-only" />{text}
        </label>)}
      </div>
    </div>

    {participants.length > 0 && <ShareBar label="Who pays what" parts={[{ key: "me", minor: meMinor, className: ME_BAR }, ...participants.map((participant, index) => ({ key: `${index}:${participant.name}`, minor: sharesMinor(index), className: personTone(participant.name.trim().toLowerCase()).bar }))]} />}

    <ul className="space-y-2">
      <li className="flex min-h-10 items-center gap-3">
        <MeAvatar />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">You</span>
          <select aria-label="Your category" value={meCategoryId} onChange={event => setMeCategoryId(event.target.value)} className="-ml-1 max-w-full rounded bg-transparent py-0.5 pl-1 text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-brand">{categoryOptions}</select>
        </span>
        <span className={`font-mono text-sm tabular-nums ${meMinor <= 0n ? "text-danger" : ""}`}>{money(meMinor)}</span>
        <span className="size-8 shrink-0" />
      </li>
      {extraCategories.map((row, index) => <li key={index} className="flex items-center gap-2 pl-12">
        <select aria-label="Category for part of your share" value={row.categoryId ?? ""} onChange={event => setExtraCategories(extraCategories.map((item, i) => i === index ? { ...item, categoryId: event.target.value || null } : item))} className={`${field} flex-1`}>{categoryOptions}</select>
        <input aria-label="Amount in that category" value={row.amount} inputMode="decimal" placeholder="0.00" onChange={event => setExtraCategories(extraCategories.map((item, i) => i === index ? { ...item, amount: event.target.value } : item))} className={`${field} w-24 text-right font-mono`} />
        <button type="button" aria-label="Remove category" onClick={() => setExtraCategories(extraCategories.filter((_, i) => i !== index))} className={iconButton}><X className="size-4" aria-hidden="true" /></button>
      </li>)}
      {participants.map((participant, index) => <li key={`${index}:${participant.name}`} className="flex min-h-10 items-center gap-3">
        <Avatar name={participant.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{participant.name}</span>
          {participant.personId && accounts[participant.personId]
            ? <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-mono">{accounts[participant.personId]}</span>
                <button type="button" aria-label={`Forget ${participant.name}’s account`} onClick={() => forget(participant.personId ?? "")} className="underline-offset-2 hover:text-foreground hover:underline">Forget</button>
              </span>
            : <input aria-label={`IBAN for ${participant.name}`} value={participant.iban ?? ""} maxLength={42} autoComplete="off" placeholder="IBAN (optional)" onChange={event => patch(index, { iban: event.target.value })} className="w-full max-w-64 rounded bg-transparent py-0.5 font-mono text-xs placeholder:font-sans focus-visible:outline-2 focus-visible:outline-brand" />}
        </span>
        {shareMode === "exact"
          ? <input aria-label={`Amount for ${participant.name}`} value={participant.amount ?? ""} inputMode="decimal" placeholder="0.00" onChange={event => patch(index, { amount: event.target.value })} className={`${field} w-28 text-right font-mono`} />
          : <span className="font-mono text-sm tabular-nums">{money(sharesMinor(index))}</span>}
        <button type="button" aria-label={`Remove ${participant.name}`} onClick={() => setParticipants(participants.filter((_, i) => i !== index))} className={iconButton}><X className="size-4" aria-hidden="true" /></button>
      </li>)}
    </ul>

    <div className="space-y-2">
      <div className="flex gap-2">
        <input value={draft} autoComplete="off" maxLength={100} aria-label="Add someone" placeholder="Add someone" onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); add(draft); } }} className={`${field} flex-1`} />
        <button type="button" aria-label="Add" disabled={!draft.trim() || !canAddLine} onClick={() => add(draft)} className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-input hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-40"><Plus className="size-4" aria-hidden="true" /></button>
      </div>
      {available.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label="Saved contacts">{available.slice(0, 8).map(person => <li key={person.id}>
        <button type="button" onClick={() => add(person.name)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-input py-1 pl-1 pr-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand"><Avatar name={person.name} size="sm" />{person.name}{accounts[person.id] && <span className="font-mono text-xs text-muted-foreground">{accounts[person.id]}</span>}</button>
      </li>)}</ul>}
    </div>

    {showError && <p role="alert" className="text-sm text-danger">{buildError}</p>}
    {forgetError && <p role="alert" className="text-sm text-danger">{forgetError}</p>}

    <div className="flex flex-wrap items-center gap-3">
      <button disabled={!built} className={primaryButton}>{participants.length ? label : "Split"}</button>
      {participants.length > 0 && canAddLine && <button type="button" onClick={() => setExtraCategories([...extraCategories, { amount: "", categoryId: null }])} className="text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">Split my share by category</button>}
    </div>
  </SafeForm>;
}
