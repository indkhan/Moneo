import Link from "next/link";
import { control, ghostButton, outlineButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { Drawer } from "@/components/ui/drawer";
import { listRow, quietAction, Section } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { isLoanLine, type ExpensePerson, type LoanRepayment, type SharedPaybackAllocation } from "@/lib/finance/shared-expense-types";
import { addPersonAccountSafely, forgetPersonAccountSafely } from "../shared-expenses/actions";
import { Avatar } from "../shared-expenses/people-ui";
import { lineHref, shareState, type PersonShareGroup } from "../shared-expenses/share-view";
import { removeWealthItemSafely } from "./actions";
import { LoanForm } from "./loan-form";

type Payment = SharedPaybackAllocation | LoanRepayment;

export function People({ groups, payments, waiting, people, accounts, today, locale }: {
  groups: PersonShareGroup[]; payments: Payment[]; waiting: Set<string>; people: ExpensePerson[]; accounts: Record<string, string>; today: string; locale: string;
}) {
  const { money } = displayFormat(locale);
  const size = (minor: bigint) => minor < 0n ? -minor : minor, open = groups.filter(group => group.openMinor !== 0n).sort((a, b) => Number(size(b.openMinor) - size(a.openMinor))), settled = groups.filter(group => group.openMinor === 0n);
  const row = (group: PersonShareGroup) => <li key={`${group.personId}|${group.currencyCode}`}>
    <Drawer title={group.personName} hash={group.shares.filter(isLoanLine).map(loan => `item-${loan.id}`)} triggerClassName={`${listRow} w-[calc(100%+1.25rem)] text-left`} trigger={<><Avatar name={group.personName} size="sm" />
      <span className="min-w-0 flex-1 truncate font-medium">{group.personName}</span>{waiting.has(group.personId) && <span className="rounded-full bg-lime px-2 py-0.5 text-xs font-medium text-[#14161a]">Paid back?</span>}
      <span className="text-right">{group.openMinor === 0n ? <span className="text-muted-foreground">Settled</span> : <><span className="block">{money(size(group.openMinor), group.currencyCode)}</span><span className="block text-xs text-muted-foreground">{group.openMinor > 0n ? "owes you" : "you owe"}</span></>}</span></>}>
      <Person group={group} payments={payments} waiting={waiting.has(group.personId)} people={people} account={accounts[group.personId]} today={today} locale={locale} /></Drawer></li>;
  return <Section title="People" id="lent-to-people"><ul>{open.map(row)}</ul>
    {settled.length > 0 && <details open={!open.length}><summary className="w-fit cursor-pointer py-2 text-[13px] text-muted-foreground hover:text-foreground">Settled {settled.length}</summary><ul>{settled.map(row)}</ul></details>}</Section>;
}

function Person({ group, payments, waiting, people, account, today, locale }: { group: PersonShareGroup; payments: Payment[]; waiting: boolean; people: ExpensePerson[]; account?: string; today: string; locale: string }) {
  const { money, dayMonth } = displayFormat(locale), size = (minor: bigint) => money(minor < 0n ? -minor : minor, group.currencyCode);
  return <>
    <p><span className="display-figure text-[32px]">{size(group.openMinor)}</span><span className="ml-2.5 text-sm text-muted-foreground">{group.openMinor > 0n ? "owes you" : group.openMinor < 0n ? "you owe" : "settled"}</span></p>
    {waiting && <Link href="/inbox" className={`${outlineButton} mt-4`}>Check a possible payback</Link>}
    <ul className="mt-6 divide-y divide-border">{[...group.shares].sort((a, b) => b.postedOn.localeCompare(a.postedOn) || b.id.localeCompare(a.id)).map(share => {
      const state = shareState(share), loan = isLoanLine(share), paid = payments.filter(payment => payment.shareId === share.id);
      return <li key={share.id} className="py-3 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate font-medium">{loan ? share.description : <Link href={lineHref(share)} className="hover:underline">{share.description}</Link>}</span><span className="shrink-0">{money(state.originalMinor, share.currencyCode)}</span></div>
        <div className="flex items-baseline justify-between gap-3 text-[13px] text-muted-foreground"><span>{dayMonth(share.postedOn)}</span>
          <span>{state.kind === "paid" ? "Paid back" : state.kind === "youOwe" ? `You owe ${size(state.openMinor)}` : `${size(state.openMinor)} open`}</span></div>
        {paid.map(payment => <p key={payment.id} className="mt-1 flex justify-between gap-3 text-[13px] text-muted-foreground"><Link href={`/money/transactions?transaction=${payment.paymentId}`} className="truncate hover:text-foreground hover:underline">{payment.description}</Link><span className="text-success">{size(BigInt(payment.amountMinor))}</span></p>)}
        {state.openMinor !== 0n && <div className="-ml-2 mt-1 flex flex-wrap items-center"><Link className={quietAction} prefetch={false} href={`/money/transactions?status=posted&kind=ordinary&direction=${state.openMinor > 0n ? "income" : "outflow"}&paybackShare=${share.id}`}>Find the payback</Link>
          {loan && <><details className="open:order-last open:basis-full"><summary className={`${quietAction} cursor-pointer list-none`}>Edit</summary><div className="px-2 pb-3"><LoanForm loan={share} people={people} today={today} currency={share.currencyCode} locale={locale} /></div></details>
            <SafeForm action={removeWealthItemSafely}><input type="hidden" name="id" value={share.id} /><input type="hidden" name="version" value={share.loanVersion} /><input type="hidden" name="requestId" value={crypto.randomUUID()} /><button aria-label={`Remove loan ${share.personName}`} className={quietAction}>Remove</button></SafeForm></>}</div>}
      </li>;
    })}</ul>
    <h3 className="mb-2 mt-8 text-[13px] font-medium text-muted-foreground">Bank account</h3>
    {account ? <SafeForm action={forgetPersonAccountSafely} className="flex items-center justify-between gap-3 text-sm"><input type="hidden" name="personId" value={group.personId} /><span>{account}</span><button aria-label={`Forget ${group.personName}’s account`} className={`${ghostButton} -mr-3`}>Forget</button></SafeForm>
      : <SafeForm action={addPersonAccountSafely} className="flex gap-2"><input type="hidden" name="personId" value={group.personId} /><input name="iban" required maxLength={42} autoComplete="off" spellCheck={false} placeholder="IBAN" aria-label={`IBAN of ${group.personName}`} className={`${control} flex-1`} /><button className={outlineButton}>Save</button></SafeForm>}
  </>;
}
