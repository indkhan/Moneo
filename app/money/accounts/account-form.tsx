"use client";

import { useActionState, useState, type ReactNode, startTransition } from "react";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton, listRow, quietAction, chip, chipInput } from "@/components/ui/page";
import { editAccount, updateBalance, archiveWithAnswer, setScalableArtifactDataSafely } from "./actions";
import { accountTypes, typeLabel } from "./naming";
import { ChevronRight, FileUp, Landmark, PencilLine, Plus, TrendingUp } from "lucide-react";
import Link from "next/link";
import { ConnectBank } from "@/components/connected-banks";
import { ConnectScalable } from "@/components/scalable-connection";
import { Drawer } from "@/components/ui/drawer";

export type EditableAccount = { id: string; name: string; type: string; version: number; archived_at: string | null };
const Hidden = ({ account, requestId }: { account: EditableAccount; requestId: string }) => <>
  <input type="hidden" name="accountId" value={account.id} /><input type="hidden" name="version" value={account.version} /><input type="hidden" name="requestId" value={requestId} />
</>;
const ErrorText = ({ error }: { error?: string }) => error ? <p role="alert" className="col-span-full text-sm text-danger">{error}</p> : null;
export function AccountForm({ account, requestId, moneyLeft, targets = [] }: { account: EditableAccount; requestId: string; moneyLeft?: string | null; targets?: { id: string; name: string; type?: string }[] }) {
  const [state, action, pending] = useActionState(editAccount, {});
  const [asking, setAsking] = useState(false);
  return <>
    <form action={action} className="grid grid-cols-2 gap-x-3 gap-y-4">
      <Hidden account={account} requestId={requestId} />
      <label className={fieldLabel}>Name<input name="name" defaultValue={account.name} required maxLength={120} className={control} /></label>
      <label className={fieldLabel}>Type<select name="type" defaultValue={account.type} className={control}>{accountTypes.map(type => <option key={type} value={type}>{typeLabel(type)}</option>)}</select></label>
      <ErrorText error={state.error} />
      <div className="col-span-2 flex justify-between gap-3"><button disabled={pending} name="operation" value="edit" className={outlineButton}>{pending ? "Saving…" : "Save"}</button>
        {moneyLeft && !account.archived_at ? <button type="button" onClick={() => setAsking(true)} aria-label={`Archive ${account.name}`} className={`${ghostButton} -mr-3`}>Archive</button>
          : <button disabled={pending} name="operation" value={account.archived_at ? "restore" : "archive"} aria-label={`${account.archived_at ? "Restore" : "Archive"} ${account.name}`} className={`${ghostButton} -mr-3`}>{account.archived_at ? "Restore" : "Archive"}</button>}</div>
    </form>
    {asking && moneyLeft && <ArchiveQuestion account={account} amount={moneyLeft} targets={targets} requestId={requestId} onCancel={() => setAsking(false)} />}
  </>;
}
export function RenameSuggestion({ account, suggestion, requestId }: { account: EditableAccount; suggestion: string; requestId: string }) {
  const [state, action, pending] = useActionState(editAccount, {});
  return <form action={action}><Hidden account={account} requestId={requestId} /><input type="hidden" name="name" value={suggestion} /><input type="hidden" name="type" value={account.type} />
    <button disabled={pending} name="operation" value="edit" className={outlineButton}>Rename to “{suggestion}”</button><ErrorText error={state.error} /></form>;
}
export function BalanceForm({ accountId, name, currency, today, expectedSnapshotId, expectedVersion, requestId, placeholder, review = [] }: {
  accountId: string; name: string; currency: string; today: string; expectedSnapshotId: string; expectedVersion: number; requestId: string; placeholder: string;
  review?: { id: string; label: string; covered: unknown }[];
}) {
  const [state, action, pending] = useActionState(updateBalance, {});
  const [asOf, setAsOf] = useState(today);
  return <form action={action} className="grid grid-cols-[1fr_1fr_auto] items-end gap-x-2 gap-y-3">
    <input type="hidden" name="accountId" value={accountId} /><input type="hidden" name="requestId" value={requestId} />
    <input type="hidden" name="expectedSnapshotId" value={expectedSnapshotId} /><input type="hidden" name="expectedVersion" value={expectedVersion} />
    <label className={fieldLabel}>Balance ({currency})<input name="amount" required inputMode="decimal" placeholder={placeholder} aria-label={`${name} balance`} className={control} /></label>
    <label className={fieldLabel}>On<input name="asOf" type="date" required value={asOf} onChange={event => setAsOf(event.target.value)} max={today} aria-label={`${name} balance as of`} className={control} /></label>
    <button disabled={pending} className={primaryButton}>{pending ? "Saving…" : "Save"}</button>
    {review.length > 0 && asOf === today && <div className="col-span-full text-[13px]">
      <input type="hidden" name="coveredTransactions" value={JSON.stringify(review.map(row => row.covered))} />
      <label className="flex items-start gap-2"><input type="checkbox" name="reviewedActivity" className="mt-0.5" />Includes today’s {review.length === 1 ? "payment" : `${review.length} payments`}</label>
      <ul className="mt-1 max-h-40 overflow-auto pl-6 text-muted-foreground">{review.map(row => <li key={row.id} className="truncate py-0.5">{row.label}</li>)}</ul></div>}
    <ErrorText error={state.error} />
  </form>;
}

type Choice = "bank" | "scalable" | "manual";
const icon = "grid size-9 shrink-0 place-items-center rounded-lg bg-muted";
const CHOICES = [["bank", "Connect a bank", Landmark], ["scalable", "Connect Scalable", TrendingUp], ["manual", "Enter by hand", PencilLine]] as const;
export function AddAccountPanel({ initial, children }: { initial?: Choice; children: ReactNode }) {
  return <Drawer trigger={<><Plus className="size-4" aria-hidden="true" />Add</>} triggerLabel="Add an account" triggerClassName={outlineButton} title="Add an account" hash="add-account" initiallyOpen={!!initial}><Choices initial={initial}>{children}</Choices></Drawer>;
}
function Choices({ initial, children }: { initial?: Choice; children: ReactNode }) {
  const [choice, setChoice] = useState(initial);
  if (choice) return <><button type="button" className={`${quietAction} -ml-2 mb-3`} onClick={() => setChoice(undefined)}>All ways</button>{choice === "bank" ? <ConnectBank /> : choice === "scalable" ? <ConnectScalable /> : children}</>;
  const row = `${listRow} w-[calc(100%+1.25rem)] text-left font-medium`, arrow = <ChevronRight className="size-4 text-subtle" aria-hidden="true" />;
  return <ul>{CHOICES.map(([id, label, Icon]) => <li key={id}><button type="button" className={row} onClick={() => setChoice(id)}><span className={icon}><Icon className="size-4.5" aria-hidden="true" /></span><span className="flex-1">{label}</span>{arrow}</button></li>)}
    <li><Link href="/import" className={row}><span className={icon}><FileUp className="size-4.5" aria-hidden="true" /></span><span className="flex-1">Import a file</span>{arrow}</Link></li></ul>;
}

type Target = { id: string; name: string; type?: string; bankSynced?: boolean };
function ArchiveQuestion({ account, amount, targets, requestId, onCancel }: { account: { id: string; name: string; version: number }; amount: string; targets: Target[]; requestId: string; onCancel: () => void }) {
  const [state, action, pending] = useActionState(archiveWithAnswer, {});
  const [outcome, setOutcome] = useState<"moved" | "cash" | "gone">();
  const [targetId, setTargetId] = useState("");
  const toBank = outcome === "moved" && targets.find(target => target.id === targetId)?.bankSynced;
  const cash = targets.filter(target => target.type === "cash");
  const choices = outcome === "moved" ? targets : outcome === "cash" && cash.length > 1 ? cash : [];
  const choice = (value: "moved" | "cash" | "gone", label: string, disabled = false) => <label className={`${chip(outcome === value)} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}><input type="radio" name="outcome" value={value} disabled={disabled} checked={outcome === value} onChange={() => setOutcome(value)} className={chipInput} />{label}</label>;
  return <form action={action} className="mt-5 flex flex-col gap-3 rounded-xl bg-muted p-4 text-sm">
    <input type="hidden" name="accountId" value={account.id} /><input type="hidden" name="version" value={account.version} /><input type="hidden" name="requestId" value={requestId} />
    <fieldset className="space-y-2"><legend className="mb-2 font-medium">{account.name} still has {amount}. Where did it go?</legend>
      <div className="flex flex-wrap gap-2">{choice("moved", "Another account", !targets.length)}{choice("cash", "Cash")}{choice("gone", "It’s gone")}</div>
    </fieldset>
    {choices.length > 0 && <label className="flex flex-wrap items-center gap-2"><span className="text-muted-foreground">To</span>
      <select name="targetAccountId" required className={`${control} max-sm:w-full`} value={targetId} onChange={event => setTargetId(event.target.value)}><option value="">Choose an account</option>{choices.map(target => <option key={target.id} value={target.id}>{target.name}</option>)}</select></label>}
    {outcome && <p className="text-xs text-muted-foreground">{outcome === "gone" ? "Net worth goes down today." : toBank ? "Completes when your bank shows it." : `Net worth stays the same${outcome === "cash" && !cash.length ? ". Adds a Cash account" : ""}.`}</p>}
    {state.error && <p role="alert" className="text-danger">{state.error}</p>}
    <div className="flex flex-wrap gap-2"><button disabled={pending || !outcome} className={primaryButton}>{pending ? "Archiving…" : "Archive"}</button>
      <button type="button" onClick={onCancel} className={outlineButton}>Cancel</button></div>
  </form>;
}

export function ScalableLiveToggle({ live }: { live: boolean }) {
  const [checked, setChecked] = useState(live);
  const [state, submit, pending] = useActionState(setScalableArtifactDataSafely, {});
  return <form>
    <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4" checked={checked} disabled={pending}
      onChange={event => { const next = event.target.checked; setChecked(next); const form = new FormData(); form.set("artifact_scalable_data", next ? "live" : "snapshot"); startTransition(() => submit(form)); }} />
      <span>Live prices on your pages and cards<span className="block text-[13px] text-muted-foreground">Slower, and needs Scalable to be reachable.</span></span></label>
    {state.error && <p role="alert" className="mt-2 text-sm text-danger">{state.error}</p>}
  </form>;
}
