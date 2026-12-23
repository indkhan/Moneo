import { Plus, Users } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageSections } from "@/components/customize/page-sections";
import { outlineButton, primaryButton } from "@/components/form-styles";
import { SkeletonCard } from "@/components/skeleton";
import { Drawer } from "@/components/ui/drawer";
import { Figure, Figures } from "@/components/ui/figure";
import { Empty, listRow, Page, PageHeader, Section } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { calendarDate } from "@/lib/finance/calendar";
import { rateBook } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { isLoanLine, type SharedExpenseShare } from "@/lib/finance/shared-expense-types";
import { expensePersonIban, listExpensePersonAccounts, listLoanRepayments, listPersonLines, listSharedExpensePeople, listSharedPaybackAllocations, listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { cn } from "@/lib/utils";
import { MissingRates } from "../../plan/currency/missing-rates";
import { loadPaybackRates } from "../shared-expenses/payback-rates";
import { PaybackReview } from "../shared-expenses/payback-review";
import { nameList } from "../shared-expenses/name-list";
import { Avatar } from "../shared-expenses/people-ui";
import { dedupePaybackReviews, owedTotals, personHref, recentCompany, summarizePeople, type PersonSummary } from "../shared-expenses/share-view";
import { SplitTogether } from "../transactions/split-together";
import { LoanForm } from "../wealth/loan-form";
import { OwedAmount } from "./owed-amount";
import { PersonPanel } from "./person-panel";

export const metadata = { title: "People" };
type Context = Awaited<ReturnType<typeof requireWorkspace>>;
type Params = { person?: string };
const SHARED = 8, RECENT_PAYMENTS = 40;

export default async function PeoplePage({ searchParams }: { searchParams: Promise<Params> }) {
  let context: Context;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const params = await searchParams;
  return <Page><Suspense fallback={<><PageHeader path="/money/people" /><div role="status"><span className="sr-only">Loading…</span><SkeletonCard /></div></>}><People context={context} person={params.person} /></Suspense></Page>;
}

async function loadSplittable({ supabase, workspace }: Context) {
  const { data, error } = await supabase.from("transactions").select("id, version, description, amount_minor::text, currency_code, posted_on").eq("workspace_id", workspace.id).eq("status", "posted").eq("kind", "ordinary")
    .lt("amount_minor", 0).is("transfer_id", null).is("refund_of_id", null).filter("review_reasons", "eq", "{}").order("posted_on", { ascending: false }).order("id").limit(RECENT_PAYMENTS);
  if (error) throw new Error(error.message);
  const split = await supabase.from("transaction_split_sets").select("transaction_id").eq("workspace_id", workspace.id).is("undone_at", null).in("transaction_id", data.map(row => row.id));
  if (split.error) throw new Error(split.error.message);
  const taken = new Set(split.data.map(row => row.transaction_id));
  return data.filter(row => !taken.has(row.id));
}

async function People({ context, person }: { context: Context; person?: string }) {
  const { supabase, workspace } = context, { id, locale, timezone, display_currency: base } = workspace, today = calendarDate(new Date(), timezone), { money, dayMonth } = displayFormat(locale, timezone);
  const [lines, people, openReviews, allocations, repayments, accounts, rates, splittable, settings, banked, cash] = await Promise.all([
    listPersonLines(supabase, id), listSharedExpensePeople(supabase, id), listSharedPaybackReviews(supabase, id, { openOnly: true }), listSharedPaybackAllocations(supabase, id), listLoanRepayments(supabase, id),
    listExpensePersonAccounts(supabase, id), loadRates(supabase, id, base, { from: today, to: today }), loadSplittable(context),
    supabase.from("workspace_settings").select("payee_name, payee_iban").eq("workspace_id", id).maybeSingle(),
    supabase.from("bank_connection_accounts").select("iban").eq("workspace_id", id).eq("currency_code", "EUR").not("iban", "is", null),
    supabase.from("accounts").select("id, name, currency_code").eq("workspace_id", id).eq("type", "cash").is("archived_at", null).order("name"),
  ]);
  for (const result of [settings, banked, cash]) if (result.error) throw result.error;
  const book = rateBook(rates, base), summaries = summarizePeople(lines, book, today), payments = [...allocations, ...repayments], totals = owedTotals(summaries), missing = [...new Set(summaries.flatMap(item => item.missingRates))];
  const known = new Set(summaries.map(item => item.personId)), idle: PersonSummary[] = people.filter(item => !known.has(item.id)).map(item => ({ personId: item.id, personName: item.name, lines: [], open: [], totalMinor: 0n, missingRates: [] }));
  const open = summaries.filter(item => item.open.length > 0), settled = [...summaries.filter(item => !item.open.length), ...idle];
  const reviews = await Promise.all(dedupePaybackReviews(openReviews).map(async review => ({ review, people, shares: lines, allocations: payments.filter(payment => payment.paymentId === review.paymentId), rates: await loadPaybackRates(supabase, id, review, lines), locale })));
  const about = (personId: string) => reviews.filter(({ review }) => review.personId ? review.personId === personId : review.candidatePersonIds.includes(personId));
  const picked = [...summaries, ...idle].find(item => item.personId === person), shares = lines.filter((line): line is SharedExpenseShare => !isLoanLine(line)), company = recentCompany(shares, people);

  const purchases = [...Map.groupBy(shares, share => share.transactionId).values()].sort((a, b) => (b[0]?.postedOn ?? "").localeCompare(a[0]?.postedOn ?? ""));
  const shared = (rows: SharedExpenseShare[]) => { const [share] = rows, left = rows.reduce((sum, row) => sum + BigInt(row.openMinor), 0n); return share && <li key={share.transactionId}><Link href={`/money/transactions?transaction=${share.transactionId}`} className={listRow}>
    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{share.description}</span><span className="block truncate text-xs text-muted-foreground">{dayMonth(share.postedOn)}, with {nameList(rows.map(row => row.personName))}</span></span>
    {left === 0n ? <span className="text-muted-foreground">Paid back</span> : <span>{money(left, share.currencyCode)}</span>}</Link></li>; };
  const row = (item: PersonSummary) => <li key={item.personId}><Link href={personHref(item.personId)} scroll={false} aria-current={item.personId === person ? "true" : undefined} className={cn(listRow, "aria-current:bg-muted")}><Avatar name={item.personName} />
    <span className="min-w-0 flex-1 truncate font-medium">{item.personName}</span>{about(item.personId).length > 0 && <span className="rounded-full bg-lime px-2 py-0.5 text-xs font-medium text-[#14161a]">Paid back?</span>}<OwedAmount summary={item} book={book} today={today} locale={locale} /></Link></li>;
  const split = splittable.length > 0 && <Drawer title="Split payments" hash="split" triggerClassName={primaryButton} trigger={<><Users className="size-4" aria-hidden="true" />Split</>}>
    <SplitTogether choose payments={splittable.map(payment => ({ ...payment, day: dayMonth(payment.posted_on) }))} company={company} requestId={crypto.randomUUID()} locale={locale} /></Drawer>;

  return <>
    <PageHeader path="/money/people" actions={<><Drawer title="Loan" hash="loan" triggerClassName={outlineButton} trigger={<><Plus className="size-4" aria-hidden="true" />Loan</>}><LoanForm people={people} today={today} currency={base} locale={locale} /></Drawer>{split}</>} />
    <PageSections page="people" context={context} sections={{
      totals: lines.length > 0 ? <><Figures><Figure label="Owed to you" value={money(totals.toYouMinor, base)} highlight={totals.toYouMinor > 0n} />{totals.byYouMinor > 0n && <Figure label="You owe" value={money(totals.byYouMinor, base)} />}</Figures><MissingRates currencies={missing} to={base} className="mt-3" /></>
        : <Empty>Paid for someone? Split it and see here when they pay you back.</Empty>,
      paybacks: reviews.length > 0 && <Section title="Paid back?"><div className="max-w-[860px] divide-y divide-border">{reviews.map(review => <div key={`${review.review.paymentId}:${review.review.paymentVersion}`} className="py-5 first:pt-2"><PaybackReview {...review} /></div>)}</div></Section>,
      people: (open.length > 0 || settled.length > 0) && <Section title="People"><ul>{open.map(row)}</ul>
        {settled.length > 0 && <details open={!open.length}><summary className="w-fit cursor-pointer py-2 text-[13px] text-muted-foreground hover:text-foreground">Settled {settled.length}</summary><ul>{settled.map(row)}</ul></details>}</Section>,
      shared: purchases.length > 0 && <Section title="You paid"><ul>{purchases.slice(0, SHARED).map(shared)}</ul>
        {purchases.length > SHARED && <details><summary className="w-fit cursor-pointer py-2 text-[13px] text-muted-foreground hover:text-foreground">{purchases.length - SHARED} more</summary><ul>{purchases.slice(SHARED).map(shared)}</ul></details>}</Section>,
    }} />
    {picked && <PersonPanel key={picked.personId} summary={picked} account={accounts[picked.personId]} iban={accounts[picked.personId] ? await expensePersonIban(supabase, id, picked.personId) : null} payee={settings.data?.payee_name && settings.data.payee_iban ? { name: settings.data.payee_name, iban: settings.data.payee_iban } : null}
      ownIbans={(banked.data ?? []).flatMap(row => row.iban ?? [])} cashAccounts={cash.data ?? []} payments={payments} reviews={about(picked.personId)} people={people} book={book} today={today} locale={locale} />}
  </>;
}
