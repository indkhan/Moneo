"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Check, Plus } from "lucide-react";
import { amountControl, chip, ghostButton, outlineButton, primaryButton, control, fieldLabel } from "@/components/form-styles";
import { SafeForm } from "@/components/app-shell";
import { quietAction, listRow } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { formatInputAmount, formatMoney, parseManualAmount } from "@/lib/finance/format";
import { rateBook, type StoredRate } from "@/lib/finance/fx";
import { linesPaidBack, paybackValue, type PaybackPart, isLoanLine, isLoanRepayment, type ExpensePerson, type LoanRepayment, type PersonLine, type SharedPaybackAllocation, type SharedPaybackReview } from "@/lib/finance/paybacks";
import { decidePaybackSafely, undoLoanRepaymentSafely, undoPaybackAllocationSafely } from "./actions";
import { Avatar, chosenAllocations, defaultAllocations, lineHref, paymentOf, nameList, type PeopleParticipant, evenShareAmounts } from "./people-ui";
import { absMinor } from "@/lib/finance/minor";
import { useRouter } from "next/navigation";
import type { PendingResolution } from "@/lib/finance/balances";
import { splitPaymentsSafely } from "@/app/money/transactions/actions";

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

const SHOWN = 8;
export type Company = { people: ExpensePerson[]; groups: ExpensePerson[][] };
export function PeoplePicker({ company, chosen, onChange, most = 19, children }: { children?: React.ReactNode; company: Company; chosen: PeopleParticipant[]; onChange: (chosen: PeopleParticipant[]) => void; most?: number }) {
  const [draft, setDraft] = useState("");
  const same = (person: ExpensePerson) => (item: PeopleParticipant) => item.personId === person.id || item.name.toLowerCase() === person.name.toLowerCase();
  const search = draft.trim().toLowerCase();
  const offered = company.people.filter(person => chosen.some(same(person)) || !search || person.name.toLowerCase().includes(search));
  const shown = search ? offered : offered.filter((person, index) => index < SHOWN || chosen.some(same(person)));
  const added = chosen.filter(item => !company.people.some(person => same(person)(item)));
  const add = () => {
    const name = draft.trim(), saved = company.people.find(person => person.name.toLowerCase() === search);
    if (name && chosen.length < most && !chosen.some(item => item.name.toLowerCase() === search)) onChange([...chosen, { name: saved?.name ?? name, personId: saved?.id ?? null }]);
    setDraft("");
  };
  const toggle = (person: ExpensePerson) => {
    if (chosen.some(same(person))) onChange(chosen.filter(item => !same(person)(item)));
    else if (chosen.length < most) onChange([...chosen, { name: person.name, personId: person.id }]);
    setDraft("");
  };
  return <div role="group" aria-label="With" className="flex flex-wrap items-center gap-1.5">
    {children}
    {!chosen.length && !search && company.groups.map(group => <button key={group.map(person => person.id).join()} type="button" onClick={() => onChange(group.map(person => ({ name: person.name, personId: person.id })))} className={`${chip(false)} !pl-1`}>
      <span className="flex -space-x-2">{group.slice(0, 4).map(person => <span key={person.id} className="rounded-full ring-2 ring-card"><Avatar name={person.name} size="sm" /></span>)}</span>{nameList(group.map(person => person.name))}</button>)}
    {shown.map(person => <button key={person.id} type="button" aria-pressed={chosen.some(same(person))} onClick={() => toggle(person)} className={`${chip(chosen.some(same(person)))} !pl-1`}><Avatar name={person.name} size="sm" />{person.name}</button>)}
    {added.map(item => <button key={item.name} type="button" aria-pressed="true" onClick={() => onChange(chosen.filter(other => other !== item))} className={`${chip(true)} !pl-1`}><Avatar name={item.name} size="sm" />{item.name}</button>)}
    <span className="relative inline-flex"><input value={draft} autoComplete="off" maxLength={100} aria-label="Add someone" placeholder={company.people.length ? "Someone else" : "Name"} onChange={event => setDraft(event.target.value)}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); add(); } }} className={`${control} w-40 rounded-full pr-9 lg:h-8`} />
      {draft.trim() && <button type="button" aria-label="Add" onClick={add} className="absolute inset-y-0 right-0 grid w-9 place-items-center rounded-full text-muted-foreground hover:text-foreground"><Plus className="size-4" aria-hidden="true" /></button>}</span>
  </div>;
}

export function LinkChoices({ options, initial }: { options: { key: string; label: string; panel: ReactNode }[]; initial?: string }) {
  const [open, setOpen] = useState<string | null>(initial ?? null);
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2">{options.map(option => <button key={option.key} type="button" aria-expanded={open === option.key} onClick={() => setOpen(current => current === option.key ? null : option.key)} className={chip(open === option.key)}>{option.label}</button>)}</div>
    {options.map(option => <div key={option.key} hidden={open !== option.key} className="space-y-4 rounded-xl border border-border p-4">{option.panel}</div>)}
  </div>;
}

export type PendingPosting = { id: string; version: number; description: string; posted_on: string; amount_minor: string };
export function PendingHoldEditor({ pending, currency, releasedMinor, postings = [], resolutions = [], importId, sourceId }: {
  pending: PendingPosting; currency: string; releasedMinor: string; postings?: PendingPosting[]; resolutions?: PendingResolution[];
  importId?: string; sourceId?: string;
}) {
  const router = useRouter();
  const outstanding = -BigInt(pending.amount_minor) - BigInt(releasedMinor);
  const [postedId, setPostedId] = useState("");
  const [amount, setAmount] = useState(formatInputAmount(outstanding, currency));
  const [note, setNote] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(resolutionId?: string) {
    setBusy(true); setError("");
    try {
      const { pendingSettlementSchema } = await import("@/lib/finance/balances");
      const settlement = resolutionId ? null : pendingSettlementSchema.parse({ pendingId: pending.id, pendingVersion: pending.version,
        expectedReleasedMinor: releasedMinor, releasedMinor: parseManualAmount(amount, currency).toString(), note, requestId });
      const posting = postings.find(row => row.id === postedId);
      const url = sourceId && !resolutionId ? `/api/imports/${importId}/review` : "/api/pending-holds";
      const body = resolutionId ? { action: "undo", resolutionId } : sourceId ? { sourceId, action: "accept", settlement }
        : { ...settlement, action: "resolve", postedId: posting?.id ?? null, postedVersion: posting?.version ?? null };
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Pending resolution failed");
      setRequestId(crypto.randomUUID()); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Pending resolution failed"); }
    finally { setBusy(false); }
  }
  return <section aria-label="Pending hold resolution" className="flex flex-col gap-3 rounded-xl border border-border p-4 text-sm">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-medium">Pending hold: {pending.description}</h3><p className="font-mono tabular-nums">{formatMoney(outstanding, currency)} outstanding</p></div>
    <p className="text-xs text-muted-foreground">{pending.posted_on} · Original {formatMoney(pending.amount_minor, currency)}</p>
    {outstanding > 0n && <>
      {!sourceId && <label className={fieldLabel}>Settlement<select value={postedId} onChange={event => setPostedId(event.target.value)} disabled={busy} className={`${control} w-full`}>
        <option value="">Cancel hold (no posted payment)</option>
        {postings.map(row => <option key={row.id} value={row.id}>{row.posted_on} · {row.description} · {formatMoney(row.amount_minor, currency)}</option>)}
      </select></label>}
      <div className="grid gap-3 sm:grid-cols-[9rem_1fr]">
        <label className={fieldLabel}>Release ({currency})<input aria-label="Hold amount to release" value={amount} onChange={event => setAmount(event.target.value)} inputMode="decimal" disabled={busy} className={amountControl} /></label>
        <label className={fieldLabel}>Evidence or reason<input value={note} onChange={event => setNote(event.target.value)} maxLength={500} disabled={busy} className={control} /></label>
      </div>
      <p className="text-xs text-muted-foreground">Release only what your bank confirms; it can differ from the booked payment. Source records don’t change.</p>
      <button type="button" disabled={busy || !note.trim()} onClick={() => void submit()} className={`${primaryButton} self-start`}>{sourceId ? "Accept settlement and release hold" : postedId ? "Confirm settlement and release hold" : "Confirm cancellation and release hold"}</button>
    </>}
    {resolutions.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2"><p>{row.operation === "settle" ? "Settlement" : "Cancellation"} · {formatMoney(row.released_minor, currency)} · {row.note}{row.undone_at ? " · undone" : ""}</p>
      {!row.undone_at && <button type="button" className={ghostButton} disabled={busy} onClick={() => void submit(row.id)}>Undo hold resolution</button>}
    </div>)}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}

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
