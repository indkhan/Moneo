"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { control, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";

const failureMessage = (cause: unknown) => cause instanceof TypeError ? "Could not reach Moneo. Check your connection and try again; your choices are still here." : cause instanceof Error ? cause.message : "Review failed";
const focusProgress = () => document.getElementById("review-progress")?.focus();

export function ReviewActions({ importId, sourceId, rowNumber, frozenId = null, frozenName, unavailable = false, destinations = [] }: {
  importId: string; sourceId: string; rowNumber: number; frozenId?: string | null; frozenName?: string; unavailable?: boolean;
  destinations?: { id: string; name: string; currency_code: string; version: number }[];
}) {
  const router = useRouter();
  const [destinationId, setDestinationId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(action: "accept" | "reject") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/imports/${importId}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId, action, ...(destinationId && action === "accept" ? {
          accountId: destinationId, expectedRouteId: frozenId,
          expectedAccountVersion: destinations.find(account => account.id === destinationId)?.version,
        } : {}) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Review failed");
      router.refresh();
      focusProgress();
    } catch (cause) {
      setError(failureMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return <div className="flex flex-wrap items-center gap-2">
    <button className={primaryButton} type="button" aria-label={`Accept as new, row ${rowNumber}`} disabled={busy || (unavailable && !destinationId)} onClick={() => void decide("accept")}>Add it</button>
    <button className={outlineButton} type="button" aria-label={`Reject, row ${rowNumber}`} disabled={busy} onClick={() => void decide("reject")}>Leave out</button>
    {!!destinations.length && <select aria-label={`Account for row ${rowNumber}`} className={`${control} max-w-full sm:ml-auto sm:max-w-60`} value={destinationId} onChange={event => setDestinationId(event.target.value)} disabled={busy}>
      <option value="">{unavailable ? "Choose an account" : frozenName ?? "Planned account"}</option>
      {destinations.filter(account => account.id !== frozenId || unavailable).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
    </select>}
    {error && <p role="alert" className="w-full text-sm text-danger">{error}</p>}
  </div>;
}

export function ClassificationActions({ importId, transactionId, version, reasons, eventId, name }: {
  importId: string; transactionId: string; version: number; reasons?: string[]; eventId?: string; name: string;
}) {
  const router = useRouter();
  const [kind, setKind] = useState("ordinary");
  const [feeIncluded, setFeeIncluded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/imports/${importId}/classification`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(eventId ? { action: "undo", transactionId, version, eventId } : { action: "review", transactionId, version, kind, feeIncluded }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Review failed");
      router.refresh();
      focusProgress();
    } catch (cause) { setError(failureMessage(cause)); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    {!eventId && <>
      <select aria-label="Transaction type" className={control} value={kind} onChange={event => setKind(event.target.value)}>
        <option value="ordinary">Income or spending</option><option value="refund">Refund</option><option value="transfer">Between my accounts (link both first)</option>
      </select>
      {reasons?.includes("fee_semantics") && <label className="flex items-center gap-2"><input type="checkbox" checked={feeIncluded} onChange={event => setFeeIncluded(event.target.checked)} />Fee is already in the amount</label>}
    </>}
    <button type="button" className={eventId ? ghostButton : primaryButton} aria-label={`${eventId ? "Undo classification review" : "Confirm type"} for ${name}`} disabled={busy} onClick={() => void submit()}>{eventId ? "Undo" : "Confirm"}</button>
    {error && <p role="alert" className="w-full text-danger">{error}</p>}
  </div>;
}

export function UndoRowDecision({ importId, sourceId, decisionId, rowNumber }: { importId: string; sourceId: string; decisionId: string; rowNumber: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function undo() {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/imports/${importId}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceId, action: "undo", decisionId }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Review failed");
      router.refresh(); focusProgress();
    } catch (cause) { setError(failureMessage(cause)); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-center gap-2">
    {confirm ? <><button type="button" disabled={busy} onClick={() => void undo()} className={outlineButton}>{busy ? "Reopening…" : "Take it out and review again"}</button><button type="button" disabled={busy} onClick={() => setConfirm(false)} className={ghostButton}>Cancel</button></>
      : <button type="button" aria-label={`Undo decision, row ${rowNumber}`} onClick={() => setConfirm(true)} className={ghostButton}>Undo decision</button>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </div>;
}
