import { randomUUID } from "node:crypto";
import { CurrencySelect } from "@/components/currency-select";
import { control, fieldLabel, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { formatInputAmount } from "@/lib/finance/format";
import type { ExpensePerson, PersonLoan } from "@/lib/finance/shared-expense-types";
import { absMinor } from "../shared-expenses/share-view";
import { saveLoanSafely } from "./actions";

export function LoanForm({ loan, people, today, currency, locale }: { loan?: PersonLoan; people: ExpensePerson[]; today: string; currency: string; locale?: string }) {
  const id = loan?.id ?? randomUUID();
  const borrowed = loan?.openMinor.startsWith("-") ?? false;
  return <SafeForm action={saveLoanSafely} className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 text-sm">
    <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={loan?.loanVersion ?? 0} /><input type="hidden" name="requestId" value={randomUUID()} />
    {loan ? <input type="hidden" name="direction" value={borrowed ? "borrowed" : "lent"} />
      : <fieldset className="col-span-2 flex gap-5"><legend className="sr-only">Direction</legend>
        <label className="flex min-h-9 items-center gap-2"><input type="radio" name="direction" value="lent" defaultChecked className="accent-[var(--color-brand)]" />I lent</label>
        <label className="flex min-h-9 items-center gap-2"><input type="radio" name="direction" value="borrowed" className="accent-[var(--color-brand)]" />I borrowed</label>
      </fieldset>}
    <label className={`${fieldLabel} col-span-2`}>Person<input name="person" required maxLength={100} list={`people-${id}`} defaultValue={loan?.personName} className={control} /></label>
    <datalist id={`people-${id}`}>{people.map(person => <option key={person.id} value={person.name} />)}</datalist>
    <label className={fieldLabel}>{loan ? "Still open" : "Amount"}<input name="amount" required inputMode="decimal" defaultValue={loan ? formatInputAmount(absMinor(loan.openMinor), loan.currencyCode) : ""} placeholder="0.00" className={control} /></label>
    {loan ? <input type="hidden" name="currency" value={loan.currencyCode} />
      : <label className={fieldLabel}>Currency<CurrencySelect name="currency" label="Currency" defaultValue={currency} locale={locale} className="w-full" /></label>}
    <label className={fieldLabel}>Date<input name="date" type="date" required max={today} defaultValue={loan?.valuedOn ?? today} className={control} /></label>
    <button className={`${primaryButton} col-span-2 mt-1`}>{loan ? "Save" : "Add"}</button>
  </SafeForm>;
}
