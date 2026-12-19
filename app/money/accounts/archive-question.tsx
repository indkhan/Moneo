"use client";

import { useActionState, useState } from "react";
import { archiveWithAnswer } from "./actions";
import { chip, chipInput, control, outlineButton, primaryButton } from "@/components/form-styles";

type Target = { id: string; name: string; type?: string; bankSynced?: boolean };

export function ArchiveQuestion({ account, amount, targets, requestId, onCancel }: { account: { id: string; name: string; version: number }; amount: string; targets: Target[]; requestId: string; onCancel: () => void }) {
  const [state, action, pending] = useActionState(archiveWithAnswer, {});
  const [outcome, setOutcome] = useState<"moved" | "cash" | "gone">();
  const [targetId, setTargetId] = useState("");
  const toBank = outcome === "moved" && targets.find(target => target.id === targetId)?.bankSynced;
  const cash = targets.filter(target => target.type === "cash");
  const choices = outcome === "moved" ? targets : outcome === "cash" && cash.length > 1 ? cash : [];
  const choice = (value: "moved" | "cash" | "gone", label: string, disabled = false) => <label className={`${chip(outcome === value)} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}><input type="radio" name="outcome" value={value} disabled={disabled} checked={outcome === value} onChange={() => setOutcome(value)} className={chipInput} />{label}</label>;
  return <form action={action} className="mt-2 flex basis-full flex-col gap-3 rounded-xl border border-border bg-card p-4 text-sm">
    <input type="hidden" name="accountId" value={account.id} /><input type="hidden" name="version" value={account.version} /><input type="hidden" name="requestId" value={requestId} />
    <fieldset className="space-y-2"><legend className="mb-2 font-medium">{account.name} still holds {amount}. What happens to it?</legend>
      <div className="flex flex-wrap gap-2">{choice("moved", "Moved to another account", !targets.length)}{choice("cash", "Took it out as cash")}{choice("gone", "It's gone")}</div>
    </fieldset>
    {choices.length > 0 && <label className="flex flex-wrap items-center gap-2"><span className="text-muted-foreground">To</span>
      <select name="targetAccountId" required className={`${control} max-sm:w-full`} value={targetId} onChange={event => setTargetId(event.target.value)}><option value="">Choose an account</option>{choices.map(target => <option key={target.id} value={target.id}>{target.name}</option>)}</select></label>}
    {outcome && <p className="text-xs text-muted-foreground">{outcome === "gone" ? "Counts as money that left today. Net worth goes down." : toBank ? "Recorded as leaving today. Your bank's own row completes the transfer, and it counts then." : `Recorded as your own transfer today. Net worth stays the same${outcome === "cash" && !cash.length ? "; a Cash account is created" : ""}.`}</p>}
    {state.error && <p role="alert" className="text-danger">{state.error}</p>}
    <div className="flex flex-wrap gap-2"><button disabled={pending || !outcome} className={primaryButton}>{pending ? "Archiving…" : "Archive account"}</button>
      <button type="button" onClick={onCancel} className={outlineButton}>Keep it</button></div>
  </form>;
}
