"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { SafeForm } from "@/components/safe-form";
import { amountControl, control, primaryButton, quietLink } from "@/components/form-styles";
import { iconButton } from "@/components/ui/inspector";
import { formatInputAmount, formatMoney } from "@/lib/finance/format";
import { PeoplePicker, type Company } from "../shared-expenses/people-picker";
import { Avatar, ME_BAR, MeAvatar, personTone, ShareBar } from "../shared-expenses/people-ui";
import { buildPeopleSplit, type PeopleParticipant } from "../shared-expenses/share-view";
import { splitTransactionSafely } from "./actions";
import { absMinor } from "@/lib/finance/minor";

export function PeopleSplit({ id, version, amountMinor, currency, categories, query, requestId, locale, company, currentCategoryId }: {
  id: string; version: number; amountMinor: string; currency: string; categories: { id: string; name: string }[]; query: string; requestId: string; locale?: string; company: Company; currentCategoryId: string | null;
}) {
  const money = (minor: bigint) => formatMoney(minor, currency, locale);
  const [participants, setParticipants] = useState<PeopleParticipant[]>([]);
  const [withMe, setWithMe] = useState(true);
  const [meCategoryId, setMeCategoryId] = useState(currentCategoryId ?? "");
  const [extraCategories, setExtraCategories] = useState<{ amount: string; categoryId: string | null }[]>([]);
  const total = absMinor(amountMinor);

  let built: ReturnType<typeof buildPeopleSplit> | null = null, problem: string | null = null;
  if (participants.length) {
    try { built = buildPeopleSplit({ totalAbsMinor: total, currency, withMe, meCategoryId: meCategoryId || null, extraCategories: withMe ? extraCategories : [], participants, people: company.people }); }
    catch (cause) { problem = cause instanceof Error ? cause.message : "Check the amounts"; }
  }
  const patch = (index: number, amount: string) => setParticipants(participants.map((row, i) => i === index ? { ...row, amount } : row));
  const categoryOptions = <><option value="">No category</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</>;

  return <SafeForm action={splitTransactionSafely} className="flex flex-col gap-4">
    <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="query" value={query} />
    <input type="hidden" name="children" value={JSON.stringify(built?.children ?? [])} /><input type="hidden" name="confirmed" value="true" />
    <PeoplePicker company={company} chosen={participants} onChange={setParticipants} most={19 - extraCategories.length} />
    {participants.length > 0 && <>
      {built && <ShareBar label="Who pays what" parts={[{ key: "me", minor: built.meMinor, className: ME_BAR }, ...built.shares.map(share => ({ key: share.name, minor: share.amountMinor, className: personTone(share.name.toLowerCase()).bar }))]} />}
      <ul className="space-y-2 text-sm">
        {withMe && <li className="flex min-h-9 items-center gap-2.5">
          <MeAvatar size="sm" />
          <select aria-label="Your category" value={meCategoryId} onChange={event => setMeCategoryId(event.target.value)} className="-ml-1 min-w-0 flex-1 truncate rounded bg-transparent py-1 pl-1 text-muted-foreground focus-visible:outline-2 focus-visible:outline-brand">{categoryOptions}</select>
          <span className="tabular-nums">{built ? money(built.meMinor) : "—"}</span>
          <button type="button" aria-label="Leave me out" title="Leave me out" onClick={() => setWithMe(false)} className={`${iconButton} -mr-2`}><X className="size-4" aria-hidden="true" /></button>
        </li>}
        {withMe && extraCategories.map((row, index) => <li key={index} className="flex items-center gap-2 pl-8">
          <select aria-label="Category for part of your share" value={row.categoryId ?? ""} onChange={event => setExtraCategories(extraCategories.map((item, i) => i === index ? { ...item, categoryId: event.target.value || null } : item))} className={`${control} flex-1`}>{categoryOptions}</select>
          <input aria-label="Amount in that category" value={row.amount} inputMode="decimal" placeholder="0.00" onChange={event => setExtraCategories(extraCategories.map((item, i) => i === index ? { ...item, amount: event.target.value } : item))} className={`${amountControl} w-24`} />
          <button type="button" aria-label="Remove category" onClick={() => setExtraCategories(extraCategories.filter((_, i) => i !== index))} className={`${iconButton} -mr-2`}><X className="size-4" aria-hidden="true" /></button>
        </li>)}
        {participants.map((participant, index) => <li key={participant.personId ?? participant.name} className="flex min-h-9 items-center gap-2.5">
          <Avatar name={participant.name} size="sm" /><span className="min-w-0 flex-1 truncate font-medium">{participant.name}</span>
          <input aria-label={`Amount for ${participant.name}`} value={participant.amount ?? ""} inputMode="decimal" placeholder={built?.shares[index] ? formatInputAmount(built.shares[index].amountMinor, currency) : "0.00"} onChange={event => patch(index, event.target.value)} className={`${amountControl} w-28 placeholder:text-foreground`} />
          <button type="button" aria-label={`Remove ${participant.name}`} onClick={() => setParticipants(participants.filter((_, i) => i !== index))} className={`${iconButton} -mr-2`}><X className="size-4" aria-hidden="true" /></button>
        </li>)}
      </ul>
      {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button disabled={!built} className={primaryButton}>Split</button>
        {withMe ? participants.length + extraCategories.length < 19 && <button type="button" onClick={() => setExtraCategories([...extraCategories, { amount: "", categoryId: null }])} className={quietLink}>Split my share by category</button>
          : <button type="button" onClick={() => setWithMe(true)} className={quietLink}>Add me back</button>}
      </div>
    </>}
  </SafeForm>;
}
