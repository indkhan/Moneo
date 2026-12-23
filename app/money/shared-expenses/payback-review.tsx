"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Check, ChevronDown, Undo2 } from "lucide-react";
import { SafeForm } from "@/components/safe-form";
import { decidePaybackSafely, undoLoanRepaymentSafely, undoPaybackAllocationSafely } from "./actions";
import { isLoanLine, isLoanRepayment, type ExpensePerson, type LoanRepayment, type PersonLine, type SharedPaybackAllocation, type SharedPaybackReview } from "@/lib/finance/shared-expense-types";
import { formatInputAmount, formatMoney, parseManualAmount } from "@/lib/finance/format";
import { absMinor, defaultAllocations, lineHref, settleableMinor } from "./share-view";
import { ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { Avatar } from "./people-ui";

const transactionHref = (id: string) => `/money/transactions?transaction=${id}`;
const shortDate = (iso: string, locale?: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });
const chip = (active: boolean) => `inline-flex min-h-9 items-center gap-1.5 rounded-full border py-1 pl-1 pr-3 text-sm focus-visible:outline-2 focus-visible:outline-brand ${active ? "border-foreground bg-foreground text-background" : "border-input hover:bg-muted"}`;

export function PaybackReview({ review, people, shares, allocations, locale, manual = false, targetShare }: {
  review: SharedPaybackReview;
  people: ExpensePerson[];
  shares: PersonLine[];
  allocations: (SharedPaybackAllocation | LoanRepayment)[];
  locale?: string;
  manual?: boolean;
  targetShare?: PersonLine;
}) {
  const money = (minor: bigint | string, currency = review.currencyCode) => formatMoney(minor, currency, locale);
  const amountAbs = absMinor(review.amountMinor);
  const remainingAbs = absMinor(review.remainingMinor);
  const isReturn = BigInt(review.amountMinor) < 0n;
  const openForPayment = (share: PersonLine) => settleableMinor(share, review);
  const personName = (personId: string) => people.find(person => person.id === personId)?.name ?? shares.find(share => share.personId === personId)?.personName ?? "Someone";
  const candidateIds = [...new Set([review.personId, ...review.candidatePersonIds].filter((id): id is string => Boolean(id)))];
  const suggested = defaultAllocations(review, shares);
  const initialSelection = targetShare ? defaultAllocations({ ...review, suggestedShareIds: [targetShare.id] }, shares) : suggested;
  const [chosenPersonId, setChosenPersonId] = useState(review.personId ?? (candidateIds.length === 1 ? candidateIds[0] ?? "" : ""));
  const [sharePersonId, setSharePersonId] = useState(targetShare?.personId ?? chosenPersonId);
  const [pickerOpen, setPickerOpen] = useState(manual || (targetShare !== undefined && remainingAbs > 0n) || (review.status === "pending" && !suggested.length && Boolean(chosenPersonId)));
  const [selectedIds, setSelectedIds] = useState<string[]>(() => initialSelection.map(({ share }) => share.id));
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(initialSelection.map(({ share, amountMinor }) => [share.id, formatInputAmount(amountMinor, share.currencyCode)])));
  const [remember, setRemember] = useState(false);
  const [confirmRequestId] = useState(() => crypto.randomUUID());
  const [unrelatedRequestId] = useState(() => crypto.randomUUID());
  const [undoRequestIds] = useState(() => new Map(allocations.map(allocation => [allocation.id, crypto.randomUUID()])));
  const pickerId = useId();
  const senderName = review.personId ? personName(review.personId) : null;
  const shownSenderName = senderName ?? (chosenPersonId ? personName(chosenPersonId) : null);
  const sortedShares = [...shares].sort((a, b) => a.postedOn.localeCompare(b.postedOn) || a.id.localeCompare(b.id));
  const personShares = sortedShares.filter(share => share.personId === sharePersonId && openForPayment(share) > 0n);
  const beneficiaries = [...new Set(sortedShares.filter(share => openForPayment(share) > 0n).map(share => share.personId))];
  const manualPicker = manual || review.status === "confirmed" || review.status === "unrelated";

  let pickerInvalid = false;
  const pickerProposal: { share: PersonLine; amountMinor: bigint }[] = [];
  if (pickerOpen) {
    for (const share of sortedShares) {
      if (!selectedIds.includes(share.id)) continue;
      const openMinor = openForPayment(share);
      if (openMinor <= 0n || share.currencyCode !== review.currencyCode) { pickerInvalid = true; continue; }
      let amountMinor: bigint | null = null;
      try { amountMinor = parseManualAmount(amounts[share.id] ?? "", review.currencyCode); } catch { pickerInvalid = true; }
      if (amountMinor === null || amountMinor <= 0n || amountMinor > openMinor) { pickerInvalid = true; continue; }
      pickerProposal.push({ share, amountMinor });
    }
  }
  const suggestedUsable = suggested.length > 0 && (!review.personId || review.personId === chosenPersonId);
  const activeProposal = pickerOpen ? pickerProposal : suggested;
  const allocatedMinor = activeProposal.reduce((sum, { amountMinor }) => sum + amountMinor, 0n);
  const confirmBlocked = pickerOpen
    ? pickerInvalid || pickerProposal.length === 0 || allocatedMinor > remainingAbs
    : !suggestedUsable || allocatedMinor > remainingAbs;
  const remainderMinor = remainingAbs - allocatedMinor;
  const canConfirm = pickerOpen ? pickerProposal.length > 0 : suggestedUsable;

  const allocationList = allocations.length > 0 && <ul className="space-y-1.5 text-sm">
    {allocations.map(allocation => {
      const share = shares.find(item => item.id === allocation.shareId);
      return <li key={allocation.id} className="flex items-center gap-2">
        <Check className="size-4 shrink-0 text-success" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-mono tabular-nums">{money(absMinor(allocation.amountMinor), allocation.currencyCode)}</span>
          {share && <> · <Link className="underline-offset-2 hover:underline" href={lineHref(share)}>{share.description}</Link></>}
        </span>
        <SafeForm action={isLoanRepayment(allocation) ? undoLoanRepaymentSafely : undoPaybackAllocationSafely} className="contents">
          {isLoanRepayment(allocation)
            ? <><input type="hidden" name="eventId" value={allocation.wealthEventId} /><input type="hidden" name="loanVersion" value={allocation.loanVersion} /></>
            : <><input type="hidden" name="allocationId" value={allocation.id} /><input type="hidden" name="paymentVersion" value={allocation.paymentVersion} /></>}
          <input type="hidden" name="requestId" value={undoRequestIds.get(allocation.id) ?? ""} />
          <button className={`${ghostButton} min-h-9 gap-1.5`}><Undo2 className="size-3.5" aria-hidden="true" />Undo</button>
        </SafeForm>
      </li>;
    })}
  </ul>;

  const title = (name: string | null, verb: string) => <div className="flex min-w-0 items-center gap-3">
    <Avatar name={name ?? "?"} />
    <div className="min-w-0 flex-1">
      <p className="font-medium leading-tight">{verb}</p>
      <p className="truncate text-xs text-muted-foreground"><Link className="underline-offset-2 hover:underline" href={transactionHref(review.paymentId)}>{review.description}</Link> · {shortDate(review.postedOn, locale)}</p>
    </div>
  </div>;

  if (review.status === "unrelated" && !pickerOpen) {
    return <div className="space-y-2">
      {title(shownSenderName, `${money(amountAbs)} · not a payback`)}
      {beneficiaries.length > 0 && <button type="button" className={outlineButton} onClick={() => setPickerOpen(true)}>Link as payback</button>}
    </div>;
  }

  if ((review.status === "confirmed" && !pickerOpen) || review.status === "needs_fix") {
    return <div className="space-y-2">
      {title(shownSenderName, review.status === "needs_fix" ? `${money(amountAbs)} · needs a fresh link` : `${money(amountAbs)} · paid back`)}
      {allocationList}
      {review.status === "needs_fix" && !allocations.length && <p className="text-sm text-muted-foreground">The bank changed this payment. <Link className="underline" href={transactionHref(review.paymentId)}>Open it</Link></p>}
      {review.status === "confirmed" && remainingAbs > 0n && beneficiaries.length > 0 && <button type="button" className={outlineButton} onClick={() => setPickerOpen(true)}>Link {money(remainingAbs)} more</button>}
    </div>;
  }

  const chooseSender = (personId: string) => {
    setChosenPersonId(personId);
    setSharePersonId(personId);
    setSelectedIds([]);
    setAmounts({});
    setRemember(false);
    setPickerOpen(Boolean(personId));
  };

  const pick = (share: PersonLine) => {
    const open = openForPayment(share);
    setSelectedIds([...selectedIds, share.id]);
    setAmounts({ ...amounts, [share.id]: formatInputAmount(remainderMinor > 0n && remainderMinor < open ? remainderMinor : open, share.currencyCode) });
  };

  const senderQuestion = !manual && !senderName && candidateIds.length > 0;
  const heading = isReturn ? `You sent ${shownSenderName ?? "someone"} ${money(amountAbs)}` : `${shownSenderName ?? "Someone"} sent ${money(amountAbs)}`;

  return <div className="space-y-3">
    {!manual && title(shownSenderName, heading)}
    {allocationList}

    {senderQuestion && !(candidateIds.length === 1 && chosenPersonId === candidateIds[0]) && <div role="group" aria-label={isReturn ? "Who got this?" : "Who sent this?"} className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-sm text-muted-foreground">Who?</span>
      {candidateIds.map(id => <button key={id} type="button" aria-pressed={chosenPersonId === id} onClick={() => chooseSender(id)} className={chip(chosenPersonId === id)}><Avatar name={personName(id)} size="sm" />{personName(id)}</button>)}
    </div>}

    {!pickerOpen && activeProposal.length > 0 && <ul className="space-y-1.5">
      {activeProposal.map(({ share, amountMinor }) => <li key={share.id} className="flex items-center gap-2 rounded-lg bg-success-soft px-3 py-2 text-sm">
        <Check className="size-4 shrink-0 text-success" aria-hidden="true" />
        <Link className="min-w-0 flex-1 truncate underline-offset-2 hover:underline" href={lineHref(share)}>{share.description}<span className="text-muted-foreground"> · {shortDate(share.postedOn, locale)}</span></Link>
        <span className="font-mono tabular-nums">{money(amountMinor, share.currencyCode)}{amountMinor < openForPayment(share) && <span className="text-muted-foreground"> of {money(openForPayment(share), share.currencyCode)}</span>}</span>
      </li>)}
    </ul>}

    {pickerOpen && <div id={pickerId} className="space-y-2">
      {beneficiaries.length > 1 && <div role="group" aria-label="Whose share does this cover?" className="flex flex-wrap gap-1.5">
        {beneficiaries.map(id => <button key={id} type="button" aria-pressed={sharePersonId === id} onClick={() => setSharePersonId(id)} className={chip(sharePersonId === id)}><Avatar name={personName(id)} size="sm" />{personName(id)}</button>)}
      </div>}
      {personShares.map(share => {
        const openMinor = openForPayment(share);
        const sameCurrency = share.currencyCode === review.currencyCode;
        const checked = sameCurrency && selectedIds.includes(share.id);
        return <div key={share.id} className="flex items-center gap-3 rounded-lg bg-muted px-3 py-2">
          <label className="flex min-w-0 flex-1 items-center gap-3">
            <input type="checkbox" checked={checked} disabled={!sameCurrency} className="size-4 shrink-0 accent-[var(--color-brand)]"
              onChange={event => event.target.checked ? pick(share) : setSelectedIds(selectedIds.filter(id => id !== share.id))} />
            <span className="min-w-0 flex-1 text-sm">
              <span className="block truncate font-medium">{share.description}</span>
              <span className="block text-xs text-muted-foreground">{shortDate(share.postedOn, locale)} · {sameCurrency ? `${money(openMinor, share.currencyCode)} owed` : `${share.currencyCode} · other currency`}</span>
            </span>
          </label>
          {checked && <input value={amounts[share.id] ?? ""} inputMode="decimal" aria-label={`Amount for ${share.description}`}
            onChange={event => setAmounts({ ...amounts, [share.id]: event.target.value })} className="h-10 w-24 rounded-lg border border-input bg-card px-2 text-right font-mono text-sm focus-visible:outline-2 focus-visible:outline-brand" />}
        </div>;
      })}
      {!personShares.length && <p className="text-sm text-muted-foreground">{sharePersonId ? `Nothing open for ${personName(sharePersonId)}.` : "Pick whose share."}</p>}
    </div>}

    {remainderMinor !== 0n && activeProposal.length > 0 && <p className={`text-sm ${remainderMinor < 0n ? "text-danger" : "text-muted-foreground"}`}>
      {remainderMinor < 0n ? `${money(-remainderMinor)} too much` : `${money(remainderMinor)} ${isReturn ? "left over" : "stays yours"}`}
    </p>}

    <div className="flex flex-wrap items-center gap-2">
      <SafeForm action={decidePaybackSafely} className="contents">
        <input type="hidden" name="paymentId" value={review.paymentId} />
        <input type="hidden" name="paymentVersion" value={review.paymentVersion} />
        <input type="hidden" name="requestId" value={confirmRequestId} />
        <input type="hidden" name="kind" value="confirm" />
        <input type="hidden" name="shares" value={JSON.stringify(activeProposal.flatMap(({ share, amountMinor }) => isLoanLine(share) ? [] : [{ shareId: share.id, transactionVersion: share.transactionVersion, amountMinor: amountMinor.toString() }]))} />
        <input type="hidden" name="loans" value={JSON.stringify(activeProposal.flatMap(({ share, amountMinor }) => isLoanLine(share) ? [{ itemId: share.id, amountMinor: amountMinor.toString() }] : []))} />
        {!manual && chosenPersonId && <input type="hidden" name="payerPersonId" value={chosenPersonId} />}
        {!manual && remember && chosenPersonId && <input type="hidden" name="rememberSenderAs" value={chosenPersonId} />}
        {canConfirm && <button disabled={confirmBlocked} className={primaryButton}>{manual ? "Link payback" : "Confirm"}</button>}
      </SafeForm>
      {!manual && suggested.length > 0 && <button type="button" aria-expanded={pickerOpen} aria-controls={pickerId} onClick={() => setPickerOpen(open => !open)} className={`${ghostButton} gap-1`}>{pickerOpen ? "Done" : "Change"}<ChevronDown className={`size-4 transition-transform ${pickerOpen ? "rotate-180" : ""}`} aria-hidden="true" /></button>}
      {!manualPicker && <SafeForm action={decidePaybackSafely} className="contents">
        <input type="hidden" name="paymentId" value={review.paymentId} />
        <input type="hidden" name="paymentVersion" value={review.paymentVersion} />
        <input type="hidden" name="requestId" value={unrelatedRequestId} />
        <input type="hidden" name="kind" value="unrelated" />
        <button className={`${ghostButton} ml-auto`}>Not a payback</button>
      </SafeForm>}
    </div>
    {!manual && chosenPersonId && !review.personId && canConfirm && <label className="flex items-center gap-2 text-xs text-muted-foreground">
      <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} className="accent-[var(--color-brand)]" />Remember {personName(chosenPersonId)}’s account
    </label>}
  </div>;
}
