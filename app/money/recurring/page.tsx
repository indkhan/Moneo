import { Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { addAssumptionSafely, deleteAssumptionSafely, toggleAssumptionSafely, updateAssumptionSafely } from "@/app/plan/actions";
import { PlanningHistory } from "@/app/plan/history";
import { cadenceLabels } from "@/lib/finance/cadences";
import { ghostButton, primaryButton } from "@/components/form-styles";
import { PageSections } from "@/components/customize/page-sections";
import { SafeForm } from "@/components/safe-form";
import { Skeleton } from "@/components/skeleton";
import { Amount } from "@/components/ui/amount";
import { CategoryTile } from "@/components/ui/category";
import { Drawer } from "@/components/ui/drawer";
import { Figure, Figures } from "@/components/ui/figure";
import { Empty, listRow, Page, PageHeader, Section } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { recurringCadences } from "@/lib/finance/cadences";
import { calendarDate } from "@/lib/finance/calendar";
import { formatInputAmount } from "@/lib/finance/format";
import { rateBook } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { expandSchedule } from "@/lib/finance/model";
import { loadPriceChanges } from "@/lib/finance/price-changes";
import { monthlyEquivalent } from "@/lib/recurring/series";
import { cn } from "@/lib/utils";
import { MissingRates } from "@/app/plan/currency/missing-rates";
import { DetectedPatterns } from "./detected";
import { OccurrenceReview } from "./occurrences";
import { RecurringReview } from "./review";
import { ScheduleFields } from "./schedule-fields";
import { absMinor } from "@/lib/finance/minor";

export const metadata = { title: "Bills" };

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
const billsShowNoPriceChangeWhenLookupFails = (): Awaited<ReturnType<typeof loadPriceChanges>> => new Map();

async function loadBills({ supabase, workspace }: Context, today: string) {
  const { data, error } = await supabase.from("financial_assumptions").select("id, name, category:categories(name), account_id, amount_minor::text, currency_code, cadence, starts_on, ends_on, schedule_anchor_on, source, confirmed, enabled, version")
    .eq("workspace_id", workspace.id).is("removed_at", null).order("name").limit(500);
  if (error) throw error;
  return data.map(item => {
    const amount = BigInt(item.amount_minor), next = expandSchedule({ ...item, enabled: true, account_id: item.account_id ?? "unassigned" }, today, 400)[0]?.date ?? null;
    return { ...item, amount, next, active: item.enabled && item.confirmed && next !== null, repeats: (recurringCadences as readonly string[]).includes(item.cadence) };
  }).sort((a, b) => (a.next ?? "9999").localeCompare(b.next ?? "9999") || a.name.localeCompare(b.name));
}
type Bill = Awaited<ReturnType<typeof loadBills>>[number];

export default async function BillsPage({ searchParams }: { searchParams?: Promise<{ add?: string }> } = {}) {
  let context: Context;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { supabase, workspace } = context, { locale, display_currency: currency } = workspace, today = calendarDate(new Date(), workspace.timezone);
  const [bills, accountRows, categoryRows, priceChanges, params, rates] = await Promise.all([loadBills(context, today),
    supabase.from("accounts").select("id, name, currency_code, archived_at").eq("workspace_id", workspace.id).order("name"),
    supabase.from("categories").select("name").eq("workspace_id", workspace.id).order("name").limit(500),
    loadPriceChanges(supabase, workspace.id).catch(billsShowNoPriceChangeWhenLookupFails), searchParams, loadRates(supabase, workspace.id, currency, { from: today, to: today })]);
  if (accountRows.error) throw accountRows.error;
  if (categoryRows.error) throw categoryRows.error;
  const categories = categoryRows.data.map(row => row.name), names = new Map(accountRows.data.map(account => [account.id, account.name]));
  const accounts = accountRows.data.filter(account => !account.archived_at).map(account => ({ id: account.id, name: account.name, currencyCode: account.currency_code }));
  const { money, dayMonth, date } = displayFormat(locale);

  const book = rateBook(rates, currency), withoutRate = new Set<string>(), perMonth = { out: 0n, in: 0n };
  for (const bill of bills) {
    if (!bill.active) continue;
    const monthly = bill.cadence === "daily" ? bill.amount * 365n / 12n : bill.repeats ? monthlyEquivalent(bill.amount, bill.cadence) : 0n;
    const converted = book.total([[bill.currency_code, monthly]], today, withoutRate);
    if (converted < 0n) perMonth.out -= converted; else perMonth.in += converted;
  }
  const active = bills.filter(bill => bill.active), rest = bills.filter(bill => !bill.active);

  const row = (bill: Bill) => {
    const change = priceChanges.get(`${bill.account_id}:${bill.name}`), state = !bill.next ? "Ended" : !bill.enabled ? "Paused" : !bill.confirmed ? "Estimate" : null;
    const identity = () => <><input type="hidden" name="assumptionId" value={bill.id} /><input type="hidden" name="version" value={bill.version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} /></>;
    return <li key={bill.id}><Drawer title={bill.name} triggerLabel={`Edit ${bill.name}`} triggerClassName={`${listRow} w-[calc(100%+1.25rem)] text-left`} trigger={<>
      <CategoryTile name={bill.category?.name} />
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{bill.name}</span><span className="block truncate text-xs text-muted-foreground">{[state, cadenceLabels[bill.cadence as keyof typeof cadenceLabels] ?? bill.cadence, bill.account_id && names.get(bill.account_id), bill.ends_on && `until ${date(bill.ends_on)}`].filter(Boolean).join(" · ")}</span></span>
      <span className="text-right"><Amount minor={bill.amount} currency={bill.currency_code} locale={locale} />
        {change ? <span className={cn("block text-xs", change.changeMinor > 0n ? "text-warning" : "text-success")}>{change.changeMinor > 0n ? "Up" : "Down"} {money(change.changeMinor > 0n ? change.changeMinor : -change.changeMinor, change.currencyCode)}</span> : bill.next && !state && <span className="block text-xs text-muted-foreground">{dayMonth(bill.next)}</span>}</span></>}>
      <SafeForm action={updateAssumptionSafely} className="grid grid-cols-2 gap-x-3 gap-y-4">{identity()}
        <ScheduleFields ends categories={categories} defaults={{ name: bill.name, amount: formatInputAmount(absMinor(bill.amount), bill.currency_code), direction: bill.amount < 0n ? "out" : "in", cadence: bill.cadence, startsOn: bill.next ?? bill.starts_on, endsOn: bill.ends_on ?? "", category: bill.category?.name ?? "", currencyCode: bill.currency_code }} />
        <button className={`${primaryButton} col-span-2 mt-2`}>Save</button></SafeForm>
      <div className="mt-4 flex gap-1"><SafeForm action={toggleAssumptionSafely}>{identity()}<input type="hidden" name="enabled" value={bill.enabled ? "false" : "true"} /><button className={`${ghostButton} -ml-3`}>{bill.enabled ? "Pause" : "Resume"}</button></SafeForm>
        <SafeForm action={deleteAssumptionSafely}>{identity()}<button className={`${ghostButton} text-danger`}>Remove</button></SafeForm></div>
    </Drawer></li>;
  };
  const list = (title: string, items: Bill[], action?: React.ReactNode) => items.length > 0 && <Section title={title} action={action}><ul>{items.map(row)}</ul></Section>;
  const match = <Suspense fallback={null}><OccurrenceReview supabase={supabase} workspace={workspace} accountNames={names} schedules={active.filter(bill => bill.repeats)} /></Suspense>;
  const out = active.filter(bill => bill.cadence !== "once" && bill.amount < 0n), income = active.filter(bill => bill.cadence !== "once" && bill.amount > 0n), once = active.filter(bill => bill.cadence === "once");

  return <Page>
    <PageHeader path="/money/recurring" actions={accounts.length > 0 && <Drawer trigger={<><Plus className="size-4" aria-hidden="true" />Bill</>} triggerLabel="Add a bill or income" triggerClassName={primaryButton} title="New bill or income" initiallyOpen={params?.add === "1"}>
      <SafeForm action={addAssumptionSafely} className="grid grid-cols-2 gap-x-3 gap-y-4"><ScheduleFields ends accounts={accounts} categories={categories} defaults={{ name: "", amount: "", direction: "out", cadence: "monthly", startsOn: today, category: "" }} /><button className={`${primaryButton} col-span-2 mt-2`}>Add</button></SafeForm></Drawer>} />
    <PageSections page="bills" context={context} sections={{
    totals: (perMonth.out > 0n || perMonth.in > 0n || withoutRate.size > 0) && <><Figures>
      {perMonth.out > 0n && <Figure label="Out per month" value={money(-perMonth.out, currency)} note={`${money(perMonth.out * 12n, currency)} a year`} />}
      {perMonth.in > 0n && <Figure label="In per month" value={`+${money(perMonth.in, currency)}`} tone="text-success" />}</Figures>
      <MissingRates currencies={[...withoutRate]} to={currency} className="mt-3" /></>,
    review: <Suspense fallback={null}><RecurringReview supabase={supabase} workspace={workspace} prices /></Suspense>,
    bills: out.length ? list("Bills", out, match) : <Section title="Bills" action={match}><Empty>{accounts.length ? "No bills yet." : "Bills need an account first."}</Empty></Section>,
    income: list("Income", income),
    once: list("One-off", once),
    detected: <Suspense fallback={<Skeleton className="h-64" />}><DetectedPatterns supabase={supabase} workspace={workspace} names={names} today={today} categories={categories} /></Suspense>,
    ended: list("Paused and ended", rest),
    edits: <Suspense fallback={null}><PlanningHistory entityType="assumption" destination="/money/recurring" /></Suspense>,
    }} />
  </Page>;
}
