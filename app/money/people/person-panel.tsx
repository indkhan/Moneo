import { randomUUID } from "node:crypto";
import Link from "next/link";
import { renderSVG } from "uqr";
import { amountControl, control, fieldLabel, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/app-shell";
import { Inspector, quietAction, InBase } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { formatInputAmount } from "@/lib/finance/format";
import type { RateBook } from "@/lib/finance/fx";
import { paymentCode } from "@/lib/finance/transaction-input";
import { isLoanLine, type ExpensePerson, type LoanRepayment, type PersonLine, type SharedPaybackAllocation, type PersonLoan } from "@/lib/finance/paybacks";
import { addPersonAccountSafely, forgetPersonAccountSafely, paidInCashSafely, savePayeeSafely } from "@/app/money/shared-expenses/actions";
import { PaybackReview, LinkChoices } from "@/app/money/shared-expenses/payback-review";
import { Avatar, lineHref, shareState, type PersonSummary } from "@/app/money/shared-expenses/people-ui";
import { removeWealthItemSafely, saveLoanSafely } from "@/app/money/wealth/actions";
import { CopyText } from "./ask-for-it";
import { absMinor } from "@/lib/finance/minor";
import { CurrencySelect } from "@/components/ui/drawer";

export type Payback = SharedPaybackAllocation | LoanRepayment;
export type Payee = { name: string; iban: string } | null;
export type CashAccount = { id: string; name: string; currency_code: string };
const heading = "mb-1 mt-9 text-[15px] font-semibold tracking-[-0.015em]";
const readableIban = (iban: string) => iban.replace(/(.{4})(?=.)/g, "$1 ");
function PaymentCode({ code, label }: { code: string; label: string }) {
  return <figure className="w-fit"><div role="img" aria-label={label} className="size-44 overflow-hidden rounded-xl border border-border bg-white p-2 [&_svg]:size-full" dangerouslySetInnerHTML={{ __html: renderSVG(code, { ecc: "M", border: 1 }) }} /><figcaption className="mt-2 text-[13px] text-muted-foreground">{label}</figcaption></figure>;
}
export function PersonPanel({ summary, account, iban, payee, ownIbans, cashAccounts, payments, reviews, people, book, today, locale }: {
  summary: PersonSummary; account?: string; iban: string | null; payee: Payee; ownIbans: string[]; cashAccounts: CashAccount[]; payments: Payback[]; reviews: React.ComponentProps<typeof PaybackReview>[]; people: ExpensePerson[]; book: RateBook; today: string; locale: string;
}) {
  const { money } = displayFormat(locale), { personId, personName, lines, open, totalMinor } = summary, [first] = open;
  const newest = [...lines].sort((a, b) => b.postedOn.localeCompare(a.postedOn) || b.id.localeCompare(a.id)), unsettled = newest.filter(line => line.openMinor !== "0"), settled = newest.filter(line => line.openMinor === "0");
  const owed = open.filter(item => item.minor > 0n), euros = open.find(item => item.currencyCode === "EUR")?.minor ?? 0n, about = unsettled.filter(line => line.currencyCode === "EUR").map(line => line.description).join(", ");
  const request = owed.length > 0 ? requestText({ name: personName, open: owed, lines: unsettled, payee: payee && { name: payee.name, iban: readableIban(payee.iban) } }, locale) : "";
  const askCode = payee && paymentCode({ ...payee, amountMinor: euros, text: about }), payCode = iban && paymentCode({ name: personName, iban, amountMinor: -euros, text: about });
  const payeeForm = <SafeForm action={savePayeeSafely} className="grid grid-cols-1 gap-3">
    <label className={fieldLabel}>Your name, as your bank has it<input name="name" required maxLength={70} autoComplete="name" defaultValue={payee?.name} className={control} /></label>
    <label className={fieldLabel}>Your IBAN<input name="iban" required maxLength={42} autoComplete="off" spellCheck={false} list="own-ibans" defaultValue={payee?.iban ?? ownIbans[0]} className={control} /></label>
    <datalist id="own-ibans">{ownIbans.map(own => <option key={own} value={own} />)}</datalist>
    <button className={`${payee ? outlineButton : primaryButton} justify-self-start`}>Save</button></SafeForm>;
  const line = (item: PersonLine) => <Line key={item.id} item={item} payments={payments.filter(payment => payment.shareId === item.id)} people={people} today={today} locale={locale} />;

  return <Inspector label={personName} closeHref="/money/people">
    <Avatar name={personName} size="lg" />
    <h2 className="mt-4 text-lg font-semibold tracking-[-0.02em]">{personName}</h2>
    {first ? <><p className="mt-3"><span className="display-figure text-[34px]">{open.length === 1 ? money(absMinor(first.minor), first.currencyCode) : money(absMinor(totalMinor), book.currency)}</span><span className="ml-2.5 text-sm text-muted-foreground">{(open.length === 1 ? first.minor : totalMinor) > 0n ? "owes you" : "you owe"}</span></p>
      {open.length > 1 ? <p className="mt-1 text-sm text-muted-foreground">{open.map((item, index) => `${index ? item.minor < 0n ? " − " : " + " : item.minor < 0n ? "−" : ""}${money(absMinor(item.minor), item.currencyCode)}`).join("")}</p>
        : first.currencyCode !== book.currency && summary.missingRates.length === 0 && <p className="mt-1 text-sm text-muted-foreground">≈ {money(absMinor(totalMinor), book.currency)}</p>}</>
      : <p className="mt-1 text-sm text-muted-foreground">Settled</p>}

    {reviews.map(review => <section key={`${review.review.paymentId}:${review.review.paymentVersion}`} aria-label="Paid back?" className="mt-6 rounded-xl border border-border p-4"><PaybackReview {...review} /></section>)}

    {first && <div className="mt-6"><LinkChoices options={[
      ...(request ? [{ key: "ask", label: "Ask for it", panel: <>
        <p className="whitespace-pre-line text-sm">{request}</p><CopyText text={request} />
        {askCode && <PaymentCode code={askCode} label={`${personName} can scan this in their banking app`} />}
        {payee ? <details><summary className={`${quietAction} -ml-2 w-fit cursor-pointer list-none`}>Change my IBAN</summary><div className="mt-2">{payeeForm}</div></details> : payeeForm}</> }] : []),
      ...(payCode ? [{ key: "pay", label: "Pay", panel: <PaymentCode code={payCode} label="Scan this in your banking app" /> }] : []),
      { key: "cash", label: "Paid in cash", panel: open.map(item => { const accounts = cashAccounts.filter(cash => cash.currency_code === item.currencyCode); return <SafeForm key={`${item.currencyCode}:${item.minor}`} action={paidInCashSafely} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="personId" value={personId} /><input type="hidden" name="currency" value={item.currencyCode} /><input type="hidden" name="direction" value={item.minor > 0n ? "received" : "sent"} /><input type="hidden" name="requestId" value={randomUUID()} />
        <label className={fieldLabel}>{item.minor > 0n ? "You got" : "You gave"} ({item.currencyCode})<input name="amount" required inputMode="decimal" defaultValue={formatInputAmount(absMinor(item.minor), item.currencyCode)} className={`${amountControl} w-32`} /></label>
        {accounts.length > 1 && <label className={fieldLabel}>Cash account<select name="accountId" className={control}>{accounts.map(cash => <option key={cash.id} value={cash.id}>{cash.name}</option>)}</select></label>}
        <button className={primaryButton}>Save</button></SafeForm>; }) },
    ]} /></div>}

    {unsettled.length > 0 && <><h3 className={heading}>Open</h3><ul className="divide-y divide-border">{unsettled.map(line)}</ul></>}
    {settled.length > 0 && <details open={!unsettled.length} className="mt-6"><summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">Paid back {settled.length}</summary><ul className="divide-y divide-border">{settled.map(line)}</ul></details>}

    <h3 className={`${heading} mb-3`}>Bank account</h3>
    {account ? <SafeForm action={forgetPersonAccountSafely} className="flex items-center justify-between gap-3 text-sm"><input type="hidden" name="personId" value={personId} /><span>{account}</span><button aria-label={`Forget ${personName}’s account`} className={`${ghostButton} -mr-3`}>Forget</button></SafeForm>
      : <SafeForm action={addPersonAccountSafely} className="flex flex-wrap gap-2"><input type="hidden" name="personId" value={personId} /><input name="iban" required maxLength={42} autoComplete="off" spellCheck={false} placeholder="IBAN" aria-label={`IBAN of ${personName}`} className={`${control} flex-1`} /><button className={outlineButton}>Save</button></SafeForm>}
  </Inspector>;
}
function Line({ item, payments, people, today, locale }: { item: PersonLine; payments: Payback[]; people: ExpensePerson[]; today: string; locale: string }) {
  const { money, dayMonth } = displayFormat(locale), state = shareState(item), loan = isLoanLine(item), size = (minor: bigint) => money(absMinor(minor), item.currencyCode);
  return <li className="py-3 text-sm">
    <div className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate font-medium">{loan ? item.description : <Link href={lineHref(item)} className="hover:underline">{item.description}</Link>}</span><span className="shrink-0">{size(state.openMinor === 0n ? state.originalMinor : state.openMinor)}</span></div>
    <div className="flex items-baseline justify-between gap-3 text-[13px] text-muted-foreground"><span>{dayMonth(item.postedOn)}</span><span>{state.kind === "youOwe" ? "you owe" : state.kind === "partial" ? `of ${size(state.originalMinor)}` : ""}</span></div>
    {payments.map(payment => <p key={payment.id} className="mt-1 flex justify-between gap-3 text-[13px] text-muted-foreground"><Link href={`/money/transactions?transaction=${payment.paymentId}`} className="truncate hover:text-foreground hover:underline">{payment.description}, {dayMonth(payment.postedOn)}</Link><span className="shrink-0 text-success">{size(BigInt(payment.settledMinor))}</span></p>)}
    {state.openMinor !== 0n && <div className="-ml-2 mt-1 flex flex-wrap items-center"><Link className={quietAction} prefetch={false} href={`/money/transactions?status=posted&kind=ordinary&direction=${state.openMinor > 0n ? "income" : "outflow"}&from=${item.postedOn}&paybackShare=${item.id}`}>Find the payment</Link>
      {loan && <><details className="open:order-last open:basis-full"><summary className={`${quietAction} cursor-pointer list-none`}>Edit</summary><div className="px-2 pb-3"><LoanForm loan={item} people={people} today={today} currency={item.currencyCode} locale={locale} /></div></details>
        <SafeForm action={removeWealthItemSafely}><input type="hidden" name="id" value={item.id} /><input type="hidden" name="version" value={item.loanVersion} /><input type="hidden" name="requestId" value={randomUUID()} /><button aria-label={`Remove loan ${item.personName}`} className={quietAction}>Remove</button></SafeForm></>}</div>}
  </li>;
}

export function OwedAmount({ summary, book, today, locale }: { summary: PersonSummary; book: RateBook; today: string; locale: string }) {
  const { money } = displayFormat(locale), { open, totalMinor } = summary, [only, another] = open;
  if (!only) return <span className="text-muted-foreground">Settled</span>;
  return <span className="shrink-0 text-right">{another ? money(absMinor(totalMinor), book.currency) : <InBase minor={absMinor(only.minor)} currency={only.currencyCode} book={book} date={today} locale={locale} />}
    <span className="block text-xs text-muted-foreground">{(another ? totalMinor : only.minor) > 0n ? "owes you" : "you owe"}</span></span>;
}

function requestText({ name, open, lines, payee }: { name: string; open: { currencyCode: string; minor: bigint }[]; lines: PersonLine[]; payee: { name: string; iban: string } | null }, locale: string): string {
  const { money, dayMonth } = displayFormat(locale), asked = new Set(open.map(item => item.currencyCode)), parts = lines.filter(line => asked.has(line.currencyCode)).reverse();
  const total = open.map(item => money(item.minor, item.currencyCode)).join(" and "), [only, another] = parts;
  const what = only && !another ? ` for ${only.description} on ${dayMonth(only.postedOn)}.` : `:\n${parts.map(line => `${line.description}, ${dayMonth(line.postedOn)}: ${money(line.openMinor, line.currencyCode)}`).join("\n")}`;
  return `Hi ${name}, you owe me ${total}${what}${payee ? `\n${payee.name}, ${payee.iban}` : ""}`;
}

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
      : <label className={fieldLabel}>Currency<CurrencySelect name="currency" label="Currency" defaultValue={currency} locale={locale} /></label>}
    <label className={fieldLabel}>Date<input name="date" type="date" required max={today} defaultValue={loan?.valuedOn ?? today} className={control} /></label>
    <button className={`${primaryButton} col-span-2 mt-1`}>{loan ? "Save" : "Add"}</button>
  </SafeForm>;
}
