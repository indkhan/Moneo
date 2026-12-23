import Link from "next/link";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { Drawer } from "@/components/ui/drawer";
import { quietAction } from "@/components/ui/page";
import { maskAccountNumber } from "@/lib/import/csv";
import { addOwnAccountSafely, findTransfersSafely, removeOwnAccountSafely } from "./actions";

type Identifier = { id: string; account_id: string | null; iban: string | null; label: string };

export function transferResult(transfers?: string) {
  const [linked = NaN, marked = NaN, skipped = NaN] = (transfers ?? "").split("-").map(Number);
  if (![linked, marked, skipped].every(Number.isSafeInteger)) return null;
  const found = linked + marked;
  return `${found ? `${found} ${found === 1 ? "transfer" : "transfers"} found` : "No new transfers"}${skipped ? `, ${skipped} to link by hand` : ""}.`;
}

export function OwnAccounts({ identifiers, banked, accounts, transfers }: { identifiers: Identifier[]; banked: { iban: string; name: string }[]; accounts: { id: string; name: string }[]; transfers?: string }) {
  const result = transferResult(transfers), linked = (id: string | null) => id ? accounts.find(account => account.id === id)?.name ?? "Archived account" : "Not in Moneo";
  return <Drawer title="Your own IBANs" trigger="Your own IBANs" triggerClassName={`${quietAction} -ml-2`} hash="own-accounts" initiallyOpen={!!transfers}>
    <p className="text-sm text-muted-foreground">Money between these is a transfer, not spending.</p>
    <ul className="mt-4 divide-y divide-border text-sm">
      {banked.map(item => <li key={item.iban} className="flex min-h-11 items-center justify-between gap-3"><span className="min-w-0 truncate">{item.name}</span><span className="text-muted-foreground">{maskAccountNumber(item.iban)}</span></li>)}
      {identifiers.map(item => <li key={item.id} className="flex min-h-11 items-center justify-between gap-3"><span className="min-w-0 truncate">{item.label} {item.iban ? maskAccountNumber(item.iban) : ""}<span className="block text-xs text-muted-foreground">{linked(item.account_id)}</span></span>
        <SafeForm action={removeOwnAccountSafely}><input type="hidden" name="id" value={item.id} /><button aria-label={`Remove ${item.label}`} className={`${ghostButton} -mr-3`}>Remove</button></SafeForm></li>)}
    </ul>
    <SafeForm action={findTransfersSafely} className="mt-4 flex flex-wrap items-center gap-3"><button className={outlineButton}>Find transfers</button>{result && <p role="status" className="text-sm">{result} <Link className="underline underline-offset-2" href="/money/transactions?kind=transfer">See them</Link></p>}</SafeForm>
    <h3 className="mb-3 mt-8 text-[15px] font-semibold">Add an IBAN</h3>
    <SafeForm action={addOwnAccountSafely} className="grid gap-4">
      <label className={fieldLabel}>IBAN<input name="iban" required maxLength={42} autoComplete="off" spellCheck={false} className={control} /></label>
      <label className={fieldLabel}>Name<input name="label" required maxLength={120} className={control} /></label>
      <label className={fieldLabel}>Account<select name="accountId" className={control}><option value="">Not in Moneo</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
      <button className={primaryButton}>Add</button>
    </SafeForm>
  </Drawer>;
}
