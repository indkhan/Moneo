"use client";

import { useActionState, useState } from "react";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { editAccount, updateBalance } from "./actions";
import { ArchiveQuestion } from "./archive-question";
import { accountTypes, typeLabel } from "./naming";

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
