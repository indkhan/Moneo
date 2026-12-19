import Link from "next/link";
import { SafeForm } from "@/components/safe-form";
import { forgetPersonAccountSafely } from "../shared-expenses/actions";
import { formatMoney } from "@/lib/finance/format";
import type { ExpensePerson, SharedExpenseShare, SharedPaybackAllocation, SharedPaybackReview } from "@/lib/finance/shared-expense-types";
import { PaybackReview } from "../shared-expenses/payback-review";
import { Avatar, Pill } from "../shared-expenses/people-ui";
import { shareState, type PersonShareGroup } from "../shared-expenses/share-view";

const transactionHref = (id: string) => `/money/transactions?transaction=${id}`;
const shortDate = (iso: string, locale?: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });

export function LentToPeople({ groups, allocations, questions, people, accounts, shares, locale }: {
  groups: PersonShareGroup[];
  allocations: SharedPaybackAllocation[];
  questions: SharedPaybackReview[];
  people: ExpensePerson[];
  accounts: Record<string, string>;
  shares: SharedExpenseShare[];
  locale?: string;
}) {
  return <section id="lent-to-people" aria-label="Lent to people" className="scroll-mt-24 space-y-3">
    <h2 className="text-sm font-medium">Lent to people</h2>
    {groups.map(group => {
      const money = (minor: bigint | string, currency = group.currencyCode) => formatMoney(minor, currency, locale);
      return <article key={`${group.personId}|${group.currencyCode}`} className="rounded-xl border border-border bg-card">
        <header className="flex items-center gap-3 px-5 py-4">
          <Avatar name={group.personName} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-medium">{group.personName}</h3>
            {accounts[group.personId] && <SafeForm action={forgetPersonAccountSafely} className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="hidden" name="personId" value={group.personId} />
              <span className="font-mono">{accounts[group.personId]}</span>
              <button aria-label={`Forget ${group.personName}’s account`} className="underline-offset-2 hover:text-foreground hover:underline">Forget</button>
            </SafeForm>}
          </div>
          {group.openMinor > 0n ? <p className="text-right"><span className="block font-mono text-lg font-semibold tabular-nums">{money(group.openMinor)}</span><span className="block text-xs text-muted-foreground">owes you</span></p>
            : group.openMinor < 0n ? <p className="text-right"><span className="block font-mono text-lg font-semibold tabular-nums">{money(-group.openMinor)}</span><span className="block text-xs text-muted-foreground">you owe</span></p>
            : <Pill tone="paid">All settled</Pill>}
        </header>
        <ul className="divide-y divide-border border-t border-border text-sm">{[...group.shares].sort((a, b) => b.postedOn.localeCompare(a.postedOn) || b.id.localeCompare(a.id)).map(share => {
          const state = shareState(share);
          const payments = allocations.filter(allocation => allocation.shareId === share.id);
          return <li key={share.id} className="space-y-1 px-5 py-3">
            <div className="flex items-center gap-3">
              <Link href={transactionHref(share.transactionId)} className="min-w-0 flex-1 truncate underline-offset-2 hover:underline">{share.description}<span className="text-muted-foreground"> · {shortDate(share.postedOn, locale)}</span></Link>
              {state.kind === "paid" ? <Pill tone="paid">Paid back</Pill>
                : state.kind === "youOwe" ? <Pill tone="owe">You owe {money(-state.openMinor, share.currencyCode)}</Pill>
                : <Pill tone={state.kind === "partial" ? "partial" : "owed"}>{money(state.openMinor, share.currencyCode)} owed</Pill>}
              <span className="w-20 text-right font-mono tabular-nums">{money(state.originalMinor, share.currencyCode)}</span>
            </div>
            {payments.map(allocation => <p key={allocation.id} className="truncate text-xs text-muted-foreground"><Link href={transactionHref(allocation.paymentId)} className="underline-offset-2 hover:underline">{allocation.description}</Link> · {money(allocation.amountMinor, allocation.currencyCode)}</p>)}
            {state.openMinor !== 0n && <Link className="inline-flex min-h-8 items-center text-xs font-medium text-brand underline-offset-2 hover:underline" prefetch={false} href={`/money/transactions?status=posted&kind=ordinary&direction=${state.openMinor > 0n ? "income" : "outflow"}&paybackShare=${share.id}`}>{state.openMinor > 0n ? "Find payback" : "Find return"}</Link>}
          </li>;
        })}</ul>
      </article>;
    })}
    {questions.map(review => <div key={`${review.paymentId}:${review.paymentVersion}`} className="rounded-xl border border-border bg-card px-5 py-4">
      <PaybackReview review={review} people={people} shares={shares} allocations={allocations.filter(allocation => allocation.paymentId === review.paymentId)} locale={locale} />
    </div>)}
  </section>;
}
