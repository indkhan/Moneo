"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatInputAmount, formatMoney, parseManualAmount } from "@/lib/finance/format";
import { amountControl, control, fieldLabel, ghostButton, primaryButton } from "@/components/form-styles";
import type { PendingResolution } from "@/lib/finance/pending-holds";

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
      const { pendingSettlementSchema } = await import("@/lib/finance/pending-holds");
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
