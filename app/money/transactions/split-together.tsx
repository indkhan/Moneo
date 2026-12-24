"use client";

import { useState } from "react";
import { chip, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { listRow } from "@/components/ui/page";
import { formatMoney } from "@/lib/finance/format";
import { nameList } from "../shared-expenses/name-list";
import { PeoplePicker, type Company } from "../shared-expenses/people-picker";
import { evenShareAmounts, type PeopleParticipant } from "../shared-expenses/share-view";
import { splitPaymentsSafely } from "./actions";

export type SplittablePayment = { id: string; version: number; description: string; amount_minor: string; currency_code: string; day?: string };

export function SplitTogether({ payments, company, requestId, locale, choose = false }: { payments: SplittablePayment[]; company: Company; requestId: string; locale: string; choose?: boolean }) {
  const [people, setPeople] = useState<PeopleParticipant[]>([]), [withMe, setWithMe] = useState(true), [picked, setPicked] = useState<string[]>(() => choose ? [] : payments.map(payment => payment.id));
  const chosen = payments.filter(payment => picked.includes(payment.id));
  const each = new Map<string, bigint>();
  if (people.length) for (const { amount_minor, currency_code } of chosen) {
    const minor = -BigInt(amount_minor);
    if (minor > 0n) each.set(currency_code, (each.get(currency_code) ?? 0n) + (withMe ? evenShareAmounts(minor, people.length).perPersonMinor : minor / BigInt(people.length)));
  }
  const amounts = [...each].map(([currency, minor]) => formatMoney(minor, currency, locale)).join(" + ");
  return <SafeForm action={splitPaymentsSafely} className="flex flex-col gap-5">
    <input type="hidden" name="rows" value={JSON.stringify(chosen.map(({ id, version }) => ({ id, version })))} /><input type="hidden" name="people" value={JSON.stringify(people.map(({ personId, name }) => ({ personId, personName: name })))} />
    <input type="hidden" name="withMe" value={String(withMe)} /><input type="hidden" name="requestId" value={requestId} />
    <PeoplePicker company={company} chosen={people} onChange={setPeople}>
      <button type="button" aria-label="Me" aria-pressed={withMe} onClick={() => setWithMe(!withMe)} className={chip(withMe)}>Me</button></PeoplePicker>
    <ul>{payments.map(payment => <li key={payment.id}><label className={`${listRow} cursor-pointer`}>
      {choose && <input type="checkbox" checked={picked.includes(payment.id)} onChange={event => setPicked(event.target.checked ? [...picked, payment.id] : picked.filter(id => id !== payment.id))} className="size-4 shrink-0 accent-[var(--color-brand)]" />}
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{payment.description}</span>{payment.day && <span className="block text-xs text-muted-foreground">{payment.day}</span>}</span>
      <span className="tabular-nums">{formatMoney(payment.amount_minor.replace(/^-/, ""), payment.currency_code, locale)}</span></label></li>)}</ul>
    <div className="sticky bottom-0 -mx-6 -mb-8 flex items-center gap-4 border-t border-border bg-background px-6 py-4">
      <button disabled={!people.length || !chosen.length} className={primaryButton}>Split</button>
      {amounts && <p className="min-w-0 text-sm"><span className="font-medium">{amounts}</span> <span className="text-muted-foreground">{people.length > 1 ? "each from " : "from "}{nameList(people.map(person => person.name))}</span></p>}
    </div>
  </SafeForm>;
}
