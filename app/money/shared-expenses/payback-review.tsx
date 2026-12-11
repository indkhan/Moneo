"use client";

import Link from "next/link";
import { useState } from "react";
import { SafeForm } from "@/components/safe-form";
import { decidePaybackSafely, undoPaybackAllocationSafely } from "./actions";
import type { ExpensePerson, SharedExpenseShare, SharedPaybackAllocation, SharedPaybackReview } from "@/lib/finance/shared-expense-types";
import { formatInputAmount, formatMoney, parseManualAmount } from "@/lib/finance/format";
import { absMinor, defaultAllocations } from "./share-view";

const transactionHref = (id: string) => `/money/transactions?transaction=${id}`;

export function PaybackReview({ review, people, shares, allocations, locale, manual = false, targetShare }: {
  review: SharedPaybackReview;
  people: ExpensePerson[];
  shares: SharedExpenseShare[];
  allocations: SharedPaybackAllocation[];
  locale?: string;
  manual?: boolean;
  targetShare?: SharedExpenseShare;
}) {
  const money = (minor: bigint | string, currency = review.currencyCode) => formatMoney(minor, currency, locale);
  const amountAbs = absMinor(review.amountMinor);
  const remainingAbs = absMinor(review.remainingMinor);
  const isReturn = BigInt(review.amountMinor) < 0n;
  const openForPayment = (share: SharedExpenseShare) => BigInt(share.openMinor) * (isReturn ? -1n : 1n);
  const personName = (personId: string) => people.find(person => person.id === personId)?.name ?? shares.find(share => share.personId === personId)?.personName ?? "Someone";
  const candidateIds = [...new Set([review.personId, ...review.candidatePersonIds].filter((id): id is string => Boolean(id)))];
  const suggested = defaultAllocations(review, shares);
  const initialSelection = targetShare ? defaultAllocations({ ...review, suggestedShareIds: [targetShare.id] }, shares) : suggested;
  const [chosenPersonId, setChosenPersonId] = useState(review.personId ?? (candidateIds.length === 1 ? candidateIds[0] ?? "" : ""));
  const [sharePersonId, setSharePersonId] = useState(targetShare?.personId ?? chosenPersonId);
  const [pickerOpen, setPickerOpen] = useState(manual || (targetShare !== undefined && remainingAbs > 0n));
  const [selectedIds, setSelectedIds] = useState<string[]>(() => initialSelection.map(({ share }) => share.id));
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(initialSelection.map(({ share, amountMinor }) => [share.id, formatInputAmount(amountMinor, share.currencyCode)])));
  const [remember, setRemember] = useState(false);
  const [confirmRequestId] = useState(() => crypto.randomUUID());
  const [unrelatedRequestId] = useState(() => crypto.randomUUID());
  const [undoRequestIds] = useState(() => new Map(allocations.map(allocation => [allocation.id, crypto.randomUUID()])));
  const senderName = review.personId ? personName(review.personId) : null;
  const shownSenderName = senderName ?? (chosenPersonId ? personName(chosenPersonId) : null);
  const sortedShares = [...shares].sort((a, b) => a.postedOn.localeCompare(b.postedOn) || a.id.localeCompare(b.id));
  const personShares = sortedShares.filter(share => share.personId === sharePersonId && openForPayment(share) > 0n);
  const beneficiaries = [...new Set(sortedShares.filter(share => openForPayment(share) > 0n).map(share => share.personId))];
  const manualPicker = manual || review.status === "confirmed" || review.status === "unrelated";

  let pickerInvalid = false;
  const pickerProposal: { share: SharedExpenseShare; amountMinor: bigint }[] = [];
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

  const allocationList = allocations.length > 0 && <ul className="mt-2 space-y-2 text-sm">
    {allocations.map(allocation => {
      const share = shares.find(item => item.id === allocation.shareId);
      return <li key={allocation.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{formatMoney(absMinor(allocation.amountMinor), allocation.currencyCode, locale)} {BigInt(allocation.amountMinor) < 0n ? "returned" : "paid back"} · <Link className="underline" href={transactionHref(allocation.paymentId)}>{allocation.description} · {allocation.postedOn}</Link>{share && <> for <Link className="underline" href={transactionHref(share.transactionId)}>{share.description} · {share.postedOn}</Link></>}</span>
        <SafeForm action={undoPaybackAllocationSafely} className="inline">
          <input type="hidden" name="allocationId" value={allocation.id} />
          <input type="hidden" name="paymentVersion" value={allocation.paymentVersion} />
          <input type="hidden" name="requestId" value={undoRequestIds.get(allocation.id) ?? ""} />
          <button className="text-sm underline">Undo</button>
        </SafeForm>
      </li>;
    })}
  </ul>;

  if (review.status === "unrelated" && !pickerOpen) {
    return <div className="space-y-1 text-sm">
      <p className="font-medium">Not a payback</p>
      <p className="text-muted-foreground">{money(amountAbs)} received {review.postedOn} ({review.description}) is back to ordinary classification. <Link className="underline" href={transactionHref(review.paymentId)}>Open the payment</Link></p>
      {beneficiaries.length > 0 && <button type="button" className="underline" onClick={() => setPickerOpen(true)}>Link as a payback</button>}
    </div>;
  }

  if ((review.status === "confirmed" && !pickerOpen) || review.status === "needs_fix") {
    return <div className="space-y-1 text-sm">
      <p className="font-medium">{review.status === "needs_fix" ? "This payback link needs fixing" : "Paid back"}</p>
      <p className="text-muted-foreground">{money(amountAbs)} {isReturn ? "sent" : "received"} {review.postedOn} ({review.description}).{review.status === "needs_fix" && (allocations.length ? " Undo the link, then link it again with the current amounts." : " The bank posting changed. Open the payment to see its current status.")}</p>
      {allocationList}
      {review.status === "confirmed" && remainingAbs > 0n && beneficiaries.length > 0 && <button type="button" className="underline" onClick={() => setPickerOpen(true)}>Link remaining {money(remainingAbs)}</button>}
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

  return <div className="space-y-3 text-sm">
    <p className="font-medium">{manualPicker ? `Choose the shares this ${money(remainingAbs)} payment can still cover.` : shownSenderName ? `${shownSenderName} sent ${money(amountAbs)}. Is this a payback?` : `A payment of ${money(amountAbs)} arrived. Is this a payback?`}</p>
    {allocationList}
    <ul className="space-y-0.5 text-muted-foreground">
      <li>Bank, {review.postedOn}: {review.description} · <Link className="underline" href={transactionHref(review.paymentId)}>Open the payment</Link></li>
      {senderName && <li>Identified sender: {senderName}</li>}
      {!senderName && candidateIds.length > 1 && <li>More than one person could have sent this — choose who below.</li>}
      <li>{money(remainingAbs)} of this payment is not linked yet</li>
    </ul>

    {!manual && !senderName && candidateIds.length > 0 && <label className="block">Who sent this?
      <select value={chosenPersonId} onChange={event => chooseSender(event.target.value)} className="mt-1 block w-full rounded-lg border border-border bg-card px-3 py-2">
        <option value="">Choose a person</option>
        {candidateIds.map(id => <option key={id} value={id}>{personName(id)}</option>)}
      </select>
    </label>}

    {activeProposal.length > 0 && <ul className="space-y-0.5">
      {activeProposal.map(({ share, amountMinor }) => <li key={share.id}>
        {isReturn ? `You owe ${share.personName}` : `${share.personName} owes`} {money(openForPayment(share), share.currencyCode)} → {money(openForPayment(share) - amountMinor, share.currencyCode)} after this link · <Link className="underline" href={transactionHref(share.transactionId)}>{share.description} · {share.postedOn}</Link>
      </li>)}
    </ul>}

    {pickerOpen && <div className="space-y-2">
      <label className="block">Whose share does this cover?
        <select value={sharePersonId} onChange={event => setSharePersonId(event.target.value)} className="mt-1 block w-full rounded-lg border border-border bg-card px-3 py-2">
          <option value="">Choose a person</option>
          {beneficiaries.map(id => <option key={id} value={id}>{personName(id)}</option>)}
        </select>
      </label>
      {personShares.map(share => {
        const openMinor = openForPayment(share);
        const sameCurrency = share.currencyCode === review.currencyCode;
        const eligible = sameCurrency && openMinor > 0n;
        const checked = eligible && selectedIds.includes(share.id);
        return <div key={share.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2">
          <label className="flex min-w-0 flex-1 items-center gap-2">
            <input type="checkbox" checked={checked} disabled={!eligible}
              onChange={event => setSelectedIds(event.target.checked ? [...selectedIds, share.id] : selectedIds.filter(id => id !== share.id))} />
            <span className="min-w-0">{share.postedOn} · {share.description} · {openMinor > 0n ? `${money(openMinor, share.currencyCode)} owed` : share.currencyCode !== review.currencyCode ? `${money(share.openMinor, share.currencyCode)}` : "Settled"}</span>
          </label>
          <input value={amounts[share.id] ?? ""} disabled={!checked} inputMode="decimal" aria-label={`Amount to link for ${share.description}`}
            onChange={event => setAmounts({ ...amounts, [share.id]: event.target.value })} className="w-28 rounded-lg border border-border bg-card px-2 py-1.5" />
          {!sameCurrency && <span className="text-muted-foreground">Different currency ({share.currencyCode}) — linking needs exchange evidence</span>}
        </div>;
      })}
      {!personShares.length && sharePersonId && <p className="text-muted-foreground">{personName(sharePersonId)} has no purchases to link here.</p>}
      {!sharePersonId && <p className="text-muted-foreground">Choose a person to see their open purchases.</p>}
    </div>}

    <p className={remainderMinor < 0n ? "text-danger" : "text-muted-foreground"}>
      {remainderMinor < 0n
        ? `That links ${money(-remainderMinor)} more than the ${money(remainingAbs)} not yet linked. Reduce a share.`
        : `Unused remainder: ${money(remainderMinor)} of ${money(remainingAbs)} stays yours to classify.`}
    </p>

    <SafeForm action={decidePaybackSafely} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="paymentId" value={review.paymentId} />
      <input type="hidden" name="paymentVersion" value={review.paymentVersion} />
      <input type="hidden" name="requestId" value={confirmRequestId} />
      <input type="hidden" name="kind" value="confirm" />
      <input type="hidden" name="shares" value={JSON.stringify(activeProposal.map(({ share, amountMinor }) => ({ shareId: share.id, transactionVersion: share.transactionVersion, amountMinor: amountMinor.toString() })))} />
      {!manual && chosenPersonId && <input type="hidden" name="payerPersonId" value={chosenPersonId} />}
      {!manual && remember && chosenPersonId && <input type="hidden" name="rememberSenderAs" value={chosenPersonId} />}
      {(pickerOpen ? pickerProposal.length > 0 : suggestedUsable) && <button disabled={confirmBlocked} className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">Confirm</button>}
      {!manual && <button type="button" onClick={() => setPickerOpen(open => !open)} className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-muted">{pickerOpen ? "Hide shares" : "Choose shares"}</button>}
      {!manual && !isReturn && chosenPersonId && <label className="flex items-center gap-1.5 text-muted-foreground">
        <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} /> Remember the sender if the bank supplied their account
      </label>}
    </SafeForm>

    {!manualPicker && <SafeForm action={decidePaybackSafely} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="paymentId" value={review.paymentId} />
      <input type="hidden" name="paymentVersion" value={review.paymentVersion} />
      <input type="hidden" name="requestId" value={unrelatedRequestId} />
      <input type="hidden" name="kind" value="unrelated" />
      <button className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-muted">Something else</button>
      <span className="text-muted-foreground">Not a payback — it goes back to ordinary classification.</span>
    </SafeForm>}
    <p className="text-xs text-muted-foreground">Amounts are checked again when you save. If something changed since you opened this, you’ll review the new amounts instead of applying the old ones.</p>
  </div>;
}
