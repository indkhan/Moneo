import Link from "next/link";
import { SafeForm } from "@/components/safe-form";
import { addPersonAccountSafely, forgetPersonAccountSafely } from "../shared-expenses/actions";
import { formatMoney } from "@/lib/finance/format";
import { isLoanLine, type ExpensePerson, type LoanRepayment, type PersonLine, type SharedPaybackAllocation, type SharedPaybackReview } from "@/lib/finance/shared-expense-types";
import { PaybackReview } from "../shared-expenses/payback-review";
import { LoanForm } from "./loan-form";
import { removeWealthItemSafely } from "./actions";
import { control } from "@/components/form-styles";
import { Avatar, outlineButton, Pill } from "../shared-expenses/people-ui";
import { lineHref, shareState, type PersonShareGroup } from "../shared-expenses/share-view";

const transactionHref = (id: string) => `/money/transactions?transaction=${id}`;
const shortDate = (iso: string, locale?: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });

export function LentToPeople({ groups, allocations, questions, people, accounts, shares, today, locale }: {
  groups: PersonShareGroup[];
  allocations: (SharedPaybackAllocation | LoanRepayment)[];
  questions: SharedPaybackReview[];
  people: ExpensePerson[];
  accounts: Record<string, string>;
  shares: PersonLine[];
  today: string;
  locale?: string;
}) {
  return <section id="lent-to-people" aria-label="People" className="scroll-mt-24 space-y-3">
    <h2 className="text-sm font-medium">People</h2>
    {groups.map(group => {
      const money = (minor: bigint | string, currency = group.currencyCode) => formatMoney(minor, currency, locale);
      return <article key={`${group.personId}|${group.currencyCode}`} className="rounded-xl border border-border bg-card">
        <header className="flex items-center gap-3 px-5 py-4">
          <Avatar name={group.personName} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-medium">{group.personName}</h3>
            {accounts[group.personId] ? <SafeForm action={forgetPersonAccountSafely} className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="hidden" name="personId" value={group.personId} />
              <span className="font-mono">{accounts[group.personId]}</span>
              <button aria-label={`Forget ${group.personName}’s account`} className="underline-offset-2 hover:text-foreground hover:underline">Forget</button>
            </SafeForm> : <details className="text-xs text-muted-foreground"><summary className="cursor-pointer list-none underline-offset-2 hover:text-foreground hover:underline">Add IBAN</summary>
              <SafeForm action={addPersonAccountSafely} className="mt-2 flex flex-wrap gap-2">
                <input type="hidden" name="personId" value={group.personId} />
                <input name="iban" required maxLength={42} autoComplete="off" spellCheck={false} aria-label={`IBAN of ${group.personName}`} className={`${control} w-full max-w-64 font-mono`} />
                <button className={outlineButton}>Save</button>
              </SafeForm>
            </details>}
          </div>
          {group.openMinor > 0n ? <p className="text-right"><span className="block font-mono text-lg font-semibold tabular-nums">{money(group.openMinor)}</span><span className="block text-xs text-muted-foreground">owes you</span></p>
            : group.openMinor < 0n ? <p className="text-right"><span className="block font-mono text-lg font-semibold tabular-nums">{money(-group.openMinor)}</span><span className="block text-xs text-muted-foreground">you owe</span></p>
            : <Pill tone="paid">All settled</Pill>}
        </header>
        <ul className="divide-y divide-border border-t border-border text-sm">{[...group.shares].sort((a, b) => b.postedOn.localeCompare(a.postedOn) || b.id.localeCompare(a.id)).map(share => {
          const state = shareState(share);
          const payments = allocations.filter(allocation => allocation.shareId === share.id);
          return <li key={share.id} id={isLoanLine(share) ? `item-${share.id}` : undefined} className="scroll-mt-24 space-y-1 px-5 py-3">
            <div className="flex items-center gap-3">
              {isLoanLine(share) ? <span className="min-w-0 flex-1 truncate">{share.description}<span className="text-muted-foreground"> · {shortDate(share.postedOn, locale)}</span></span>
                : <Link href={lineHref(share)} className="min-w-0 flex-1 truncate underline-offset-2 hover:underline">{share.description}<span className="text-muted-foreground"> · {shortDate(share.postedOn, locale)}</span></Link>}
              {state.kind === "paid" ? <Pill tone="paid">Paid back</Pill>
                : state.kind === "youOwe" ? <Pill tone="owe">You owe {money(-state.openMinor, share.currencyCode)}</Pill>
                : <Pill tone={state.kind === "partial" ? "partial" : "owed"}>{money(state.openMinor, share.currencyCode)} owed</Pill>}
              <span className="w-20 text-right font-mono tabular-nums">{money(state.originalMinor, share.currencyCode)}</span>
            </div>
            {payments.map(allocation => <p key={allocation.id} className="truncate text-xs text-muted-foreground"><Link href={transactionHref(allocation.paymentId)} className="underline-offset-2 hover:underline">{allocation.description}</Link> · {money(allocation.amountMinor.replace("-", ""), allocation.currencyCode)}</p>)}
            {state.openMinor !== 0n && <div className="flex flex-wrap items-center gap-x-4"><Link className="inline-flex min-h-8 items-center text-xs font-medium text-brand underline-offset-2 hover:underline" prefetch={false} href={`/money/transactions?status=posted&kind=ordinary&direction=${state.openMinor > 0n ? "income" : "outflow"}&paybackShare=${share.id}`}>{state.openMinor > 0n || isLoanLine(share) ? "Find payback" : "Find return"}</Link>
              {isLoanLine(share) && <>
                <details className="text-xs text-muted-foreground open:order-last open:basis-full"><summary className="inline-flex min-h-8 cursor-pointer list-none items-center hover:text-foreground">Edit</summary><LoanForm loan={share} people={people} today={today} currency={share.currencyCode} locale={locale} /></details>
                <SafeForm action={removeWealthItemSafely}><input type="hidden" name="id" value={share.id} /><input type="hidden" name="version" value={share.loanVersion} /><input type="hidden" name="requestId" value={crypto.randomUUID()} /><button aria-label={`Remove loan ${share.personName}`} className="min-h-8 text-xs text-muted-foreground hover:text-foreground">Remove</button></SafeForm>
              </>}
            </div>}
          </li>;
        })}</ul>
      </article>;
    })}
    {questions.map(review => <div key={`${review.paymentId}:${review.paymentVersion}`} className="rounded-xl border border-border bg-card px-5 py-4">
      <PaybackReview review={review} people={people} shares={shares} allocations={allocations.filter(allocation => allocation.paymentId === review.paymentId)} locale={locale} />
    </div>)}
  </section>;
}
