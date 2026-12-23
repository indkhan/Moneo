"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { amountControl, chip, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { quietAction } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { formatInputAmount } from "@/lib/finance/format";
import { rateBook, type StoredRate } from "@/lib/finance/fx";
import { linesPaidBack, paybackValue, type PaybackPart } from "@/lib/finance/paybacks";
import { isLoanLine, isLoanRepayment, type ExpensePerson, type LoanRepayment, type PersonLine, type SharedPaybackAllocation, type SharedPaybackReview } from "@/lib/finance/shared-expense-types";
import { decidePaybackSafely, undoLoanRepaymentSafely, undoPaybackAllocationSafely } from "./actions";
import { Avatar } from "./people-ui";
import { chosenAllocations, defaultAllocations, lineHref, paymentOf } from "./share-view";
import { absMinor } from "@/lib/finance/minor";

export function PaybackReview({ review, people, shares, allocations, rates, locale, manual = false, targetShare }: {
  review: SharedPaybackReview; people: ExpensePerson[]; shares: PersonLine[]; allocations: (SharedPaybackAllocation | LoanRepayment)[]; rates: StoredRate[]; locale: string; manual?: boolean; targetShare?: PersonLine;
}) {
  const { money, dayMonth } = displayFormat(locale), code = review.currencyCode;
  const book = useMemo(() => rateBook(rates, code), [rates, code]), payment = paymentOf(review), sent = payment.amountMinor < 0n;
  const size = absMinor(review.amountMinor), remaining = absMinor(review.remainingMinor);
  const valueOf = (line: PersonLine) => paybackValue(line, payment, book);
  const open = shares.filter(line => valueOf(line) > 0n).sort((a, b) => a.postedOn.localeCompare(b.postedOn) || a.id.localeCompare(b.id));
  const nameOf = (id: string) => people.find(person => person.id === id)?.name ?? shares.find(share => share.personId === id)?.personName ?? "Someone";
  const candidates = [...new Set([review.personId, ...review.candidatePersonIds].filter((id): id is string => Boolean(id)))], [onlyCandidate = ""] = candidates.length === 1 ? candidates : [];
  const suggested = targetShare ? [targetShare] : defaultAllocations(review, shares, book).map(part => part.share);
  const [payerId, setPayerId] = useState(targetShare?.personId ?? review.personId ?? onlyCandidate), [forId, setForId] = useState(targetShare?.personId ?? review.personId ?? onlyCandidate);
  const [picked, setPicked] = useState(() => suggested.map(line => line.id)), [typed, setTyped] = useState<Record<string, string>>({});
  const [changing, setChanging] = useState(manual || !suggested.length), [linking, setLinking] = useState(false), [remember, setRemember] = useState(true);
  const [requestIds] = useState(() => ({ confirm: crypto.randomUUID(), unrelated: crypto.randomUUID(), undo: new Map(allocations.map(allocation => [allocation.id, crypto.randomUUID()])) }));
  const chosen = open.filter(line => picked.includes(line.id)), { parts, problem } = chosenAllocations(review, chosen, typed, book);
  const left = remaining - parts.reduce((sum, part) => sum + part.amountMinor, 0n), beneficiaries = [...new Set(open.map(line => line.personId))];
  const decided = review.status === "confirmed" || review.status === "unrelated" || review.status === "needs_fix";
  const settles = ({ share, amountMinor, shareMinor }: PaybackPart) => share.currencyCode === code ? money(amountMinor, code) : `${money(shareMinor, share.currencyCode)} for ${money(amountMinor, code)}`;

  const pickPerson = (id: string) => { setPayerId(id); setForId(id); setTyped({}); setPicked(linesPaidBack(open.filter(line => line.personId === id), payment, book).map(line => line.id)); setChanging(false); };
  const chips = (label: string, ids: string[], current: string, pick: (id: string) => void) => <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
    {ids.map(id => <button key={id} type="button" aria-pressed={current === id} onClick={() => pick(id)} className={`${chip(current === id)} !pl-1`}><Avatar name={nameOf(id)} size="sm" />{nameOf(id)}</button>)}</div>;
  const heading = (text: ReactNode, name: string | null) => <div className="flex items-center gap-3"><Avatar name={name ?? "?"} />
    <div className="min-w-0"><p className="font-medium">{text}</p><p className="truncate text-[13px] text-muted-foreground"><Link className="hover:text-foreground hover:underline" href={`/money/transactions?transaction=${review.paymentId}`}>{review.description}</Link> · {dayMonth(review.postedOn)}</p></div></div>;
  const linked = allocations.length > 0 && <ul className="space-y-1 text-sm">{allocations.map(allocation => {
    const share = shares.find(item => item.id === allocation.shareId);
    return <li key={allocation.id} className="flex items-center gap-2"><Check className="size-4 shrink-0 text-success" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{share ? <Link className="hover:underline" href={lineHref(share)}>{share.description}</Link> : "Paid back"}</span><span className="tabular-nums">{money(absMinor(allocation.amountMinor), allocation.currencyCode)}</span>
      <SafeForm action={isLoanRepayment(allocation) ? undoLoanRepaymentSafely : undoPaybackAllocationSafely} className="contents">
        {isLoanRepayment(allocation) ? <><input type="hidden" name="eventId" value={allocation.wealthEventId} /><input type="hidden" name="loanVersion" value={allocation.loanVersion} /></>
          : <><input type="hidden" name="allocationId" value={allocation.id} /><input type="hidden" name="paymentVersion" value={allocation.paymentVersion} /></>}
        <input type="hidden" name="requestId" value={requestIds.undo.get(allocation.id) ?? ""} /><button className={quietAction}>Undo</button></SafeForm></li>; })}</ul>;

  if (decided && !linking) {
    const canLink = review.status !== "needs_fix" && remaining > 0n && open.length > 0;
    return <div className="space-y-3">
      {heading(review.status === "unrelated" ? `${money(size, code)}, not a payback` : review.status === "needs_fix" ? "The bank changed this payment" : `${money(size, code)} paid back`, payerId ? nameOf(payerId) : null)}
      {linked}
      {canLink && <button type="button" className={outlineButton} onClick={() => { setLinking(true); setChanging(true); }}>{review.status === "unrelated" ? "It is a payback" : `Link ${money(remaining, code)} more`}</button>}
    </div>;
  }

  const name = payerId ? nameOf(payerId) : null, asked = !manual && !decided;
  return <div className="space-y-4">
    {asked && heading(name ? sent ? `Did you pay ${name} back ${money(size, code)}?` : `Did ${name} pay you back ${money(size, code)}?` : `Who ${sent ? "got" : "sent"} ${money(size, code)}?`, name)}
    {linked}
    {asked && candidates.length > 1 && chips("Who?", candidates, payerId, pickPerson)}
    {!changing && parts.length > 0 && <ul className="space-y-1 text-sm">{parts.map(part => <li key={part.share.id} className="flex items-baseline gap-3"><Link className="min-w-0 truncate hover:underline" href={lineHref(part.share)}>{part.share.description}</Link>
      <span className="shrink-0 text-[13px] text-muted-foreground">{dayMonth(part.share.postedOn)}</span><span className="ml-auto shrink-0 tabular-nums">{settles(part)}</span></li>)}</ul>}
    {changing && <>
      {beneficiaries.length > 1 && chips("Whose?", beneficiaries, forId, setForId)}
      <ul className="-mt-1">{open.filter(line => line.personId === forId || beneficiaries.length === 1).map(line => {
        const checked = picked.includes(line.id), part = parts.find(item => item.share.id === line.id);
        return <li key={line.id} className="flex min-h-12 items-center gap-3 text-sm">
          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"><input type="checkbox" checked={checked} onChange={event => setPicked(event.target.checked ? [...picked, line.id] : picked.filter(id => id !== line.id))} className="size-4 shrink-0 accent-[var(--color-brand)]" />
            <span className="min-w-0"><span className="block truncate font-medium">{line.description}</span><span className="block text-xs text-muted-foreground">{dayMonth(line.postedOn)} · {money(absMinor(line.openMinor), line.currencyCode)}</span></span></label>
          {checked && <input value={typed[line.id] ?? ""} inputMode="decimal" aria-label={`Amount for ${line.description}`} placeholder={part ? formatInputAmount(part.amountMinor, code) : "0.00"} onChange={event => setTyped({ ...typed, [line.id]: event.target.value })} className={`${amountControl} w-24 placeholder:text-foreground`} />}
        </li>; })}</ul>
      {!open.length && <p className="text-sm text-muted-foreground">Nothing is open.</p>}</>}
    {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : left > 0n && parts.length > 0 && <p className="text-[13px] text-muted-foreground">{money(left, code)} {sent ? "was for something else" : "stays yours"}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <SafeForm action={decidePaybackSafely} className="contents">
        <input type="hidden" name="paymentId" value={review.paymentId} /><input type="hidden" name="paymentVersion" value={review.paymentVersion} /><input type="hidden" name="requestId" value={requestIds.confirm} /><input type="hidden" name="kind" value="confirm" />
        <input type="hidden" name="shares" value={JSON.stringify(parts.flatMap(({ share, amountMinor, shareMinor }) => isLoanLine(share) ? [] : [{ shareId: share.id, transactionVersion: share.transactionVersion, amountMinor: amountMinor.toString(), ...(share.currencyCode === code ? {} : { shareMinor: shareMinor.toString() }) }]))} />
        <input type="hidden" name="loans" value={JSON.stringify(parts.flatMap(({ share, amountMinor }) => isLoanLine(share) ? [{ itemId: share.id, amountMinor: amountMinor.toString() }] : []))} />
        {asked && payerId && <input type="hidden" name="payerPersonId" value={payerId} />}{asked && remember && payerId && !review.personId && <input type="hidden" name="rememberSenderAs" value={payerId} />}
        {(parts.length > 0 || changing) && <button disabled={!parts.length || !!problem} className={primaryButton}>{asked ? "Yes" : "Link"}</button>}
      </SafeForm>
      {asked && <SafeForm action={decidePaybackSafely} className="contents">
        <input type="hidden" name="paymentId" value={review.paymentId} /><input type="hidden" name="paymentVersion" value={review.paymentVersion} /><input type="hidden" name="requestId" value={requestIds.unrelated} /><input type="hidden" name="kind" value="unrelated" />
        <button className={outlineButton}>No</button></SafeForm>}
      {!changing && parts.length > 0 && <button type="button" onClick={() => setChanging(true)} className={ghostButton}>Change</button>}
      {asked && payerId && !review.personId && parts.length > 0 && <label className="ml-auto flex min-h-9 items-center gap-2 text-[13px] text-muted-foreground"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} className="size-4 accent-[var(--color-brand)]" />Always {nameOf(payerId)}</label>}
    </div>
  </div>;
}
