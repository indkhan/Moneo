import { maskAccountNumber } from "@/lib/import/csv";
import { SafeForm } from "@/components/safe-form";
import Link from "next/link";
import { addOwnAccountSafely, findTransfersSafely, removeOwnAccountSafely } from "./actions";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";

type Identifier = { id: string; account_id: string | null; iban: string | null; label: string };

function resultText(transfers?: string) {
  const [linked, marked, skipped] = (transfers ?? "").split("-").map(Number);
  if (![linked, marked, skipped].every(Number.isSafeInteger)) return null;
  const found = linked + marked;
  return `${found ? `Found ${linked} transfer ${linked === 1 ? "pair" : "pairs"}${marked ? ` and ${marked} ${marked === 1 ? "payment" : "payments"} to your untracked accounts` : ""}. They no longer count as money in or out; undo any of them from the transaction.` : "No new transfers between your accounts found."}${skipped ? ` ${skipped} need a manual link (for example because of a fee).` : ""}`;
}

export function OwnAccounts({ identifiers, banked, accounts, transfers }: {
  identifiers: Identifier[]; banked: { iban: string; name: string }[]; accounts: { id: string; name: string }[]; transfers?: string;
}) {
  const result = resultText(transfers);
  const name = (id: string | null) => id ? accounts.find(account => account.id === id)?.name ?? "An archived account" : "Not tracked in Moneo";
  return <section id="own-accounts" aria-label="Identify transfers between accounts you own" className="space-y-3 rounded-xl border border-border bg-card p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-medium">Identify transfers between accounts you own</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Money moved between these isn’t income or spending. Adding an IBAN marks past transactions too.</p></div>
      <SafeForm action={findTransfersSafely}><button className={outlineButton}>Mark transfers between my accounts</button></SafeForm>
    </div>
    {result ? <p role="status" className="text-sm">{result} <Link className="underline" href="/money/transactions?kind=transfer">See transfers</Link></p> : null}
    <ul className="divide-y divide-border text-sm">
      {banked.map(item => <li key={item.iban} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{item.name} · {maskAccountNumber(item.iban)}</span><span className="text-muted-foreground">From your bank connection</span></li>)}
      {identifiers.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span>{item.label} · {item.iban ? maskAccountNumber(item.iban) : "matched by name"} <span className="text-muted-foreground">· {name(item.account_id)}</span></span>
        <SafeForm action={removeOwnAccountSafely}><input type="hidden" name="id" value={item.id} /><button aria-label={`Remove ${item.label} ${item.iban ? maskAccountNumber(item.iban) : "matched by name"}`} className={ghostButton}>Remove</button></SafeForm>
      </li>)}
    </ul>
    <SafeForm action={addOwnAccountSafely} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_auto] lg:items-end">
      <label className={fieldLabel}>IBAN<input name="iban" required maxLength={42} className={`${control} w-full font-mono`} /></label>
      <label className={fieldLabel}>Name<input name="label" required maxLength={120} className={`${control} w-full`} /></label>
      <label className={fieldLabel}>Tracked account (optional)<select name="accountId" className={`${control} w-full`}>
        <option value="">Not tracked in Moneo</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
      <button className={`${primaryButton} justify-self-start`}>Save owned IBAN</button>
    </SafeForm>
  </section>;
}
