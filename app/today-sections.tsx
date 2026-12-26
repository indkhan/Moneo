import Link from "next/link";
import { cache, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowRight, ChevronRight, Check, FileUp, Landmark } from "lucide-react";
import { RefreshPage } from "@/components/app-shell";
import { syncRecurringProposals } from "@/lib/ai/proposals";
import type { Db } from "@/lib/database";
import type { loadPriceChanges } from "@/lib/finance/insights";
import type { loadHomeSpending, Ribbon } from "@/lib/finance/expenditure";
import type { HomeReview, OpenProposal } from "@/lib/ai/open-proposals";
import { displayFormat } from "@/lib/display-format";
import { Amount, CategoryTile, hue, Ring, Empty, quietAction, Section, listRow, ghostButton, outlineButton } from "@/components/ui/page";
import { rateBook } from "@/lib/finance/fx";
import { goalProgress } from "@/lib/finance/calculations";
import { loadRates } from "@/lib/finance/balances";
import { absMinor } from "@/lib/finance/minor";
import type { FirstRun } from "@/lib/service-db";
import { SkipAiSetup } from "./home-notices";
import type { SourceCoverage } from "@/lib/finance/source-coverage";

const more = (href: string, label: string) => <Link href={href} aria-label={label} className={quietAction}>All<ChevronRight className="size-3.5" aria-hidden="true" /></Link>;
export function InboxStrip({ count, paybacks, review, proposals }: { count: number; paybacks: number; review: HomeReview | null; proposals: OpenProposal[] | null }) {
  if (!count) return null;
  const recurring = proposals?.filter(proposal => proposal.kind === "recurring_edit").length ?? 0;
  const parts = [paybacks && (paybacks === 1 ? "1 payback" : `${paybacks} paybacks`), review?.uncategorized && `${review.uncategorized} to categorize`, recurring && `${recurring} possible ${recurring === 1 ? "bill" : "bills"}`, review?.findings.length && `${review.findings.length} to check`].filter(Boolean);
  return <Link href="/inbox" className="group flex min-h-12 items-center gap-3 rounded-xl bg-muted px-4 text-sm transition-colors hover:bg-accent">
    <span className="min-w-6 rounded-full bg-lime px-1.5 text-center text-xs font-semibold leading-6">{count}</span>
    <span className="font-medium">Waiting for you</span><span className="min-w-0 truncate text-muted-foreground max-sm:hidden">{parts.join(" · ")}</span>
    <ArrowRight className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
  </Link>;
}
export async function MonthSpending({ data: pending, currency, locale }: { data: ReturnType<typeof loadHomeSpending>; currency: string; locale: string }) {
  const data = await pending, { money, month } = displayFormat(locale);
  const total = data.thisMonth.spendingMinor, largest = data.categories[0]?.spendingMinor ?? 0n;
  const pace = data.lastMonthToDate.spendingMinor, difference = total - pace;
  return <Section title={month(data.thisMonth.from)} action={more("/plan/spending", "All spending")}>
    <p className="flex flex-wrap items-baseline gap-x-2.5"><span className="display-figure text-2xl">{total < 0n ? `${money(-total, currency)} back` : money(total, currency)}</span>
      {pace > 0n && difference !== 0n && <span className="text-[13px] text-muted-foreground">{money(absMinor(difference), currency)} {difference < 0n ? "less" : "more"} than this time last month</span>}</p>
    {data.categories.length ? <ul className="mt-4">{data.categories.map(category => {
      const name = category.id ? data.categoryNames.get(category.id) : null;
      const params = new URLSearchParams({ from: data.thisMonth.from, to: data.thisMonth.to, ...category.id ? { category: category.id } : { category: "none" } });
      return <li key={category.id ?? "none"}><Link href={`/money/transactions?${params}`} className={listRow}>
        <CategoryTile name={name} />
        <span className="min-w-0 flex-1"><span className="flex justify-between gap-3"><span className="truncate font-medium">{name ?? "Uncategorized"}</span><Amount minor={category.spendingMinor} currency={currency} locale={locale} plain /></span>
          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted"><span className={name ? "hue-fill block h-full rounded-full" : "block h-full rounded-full bg-subtle"} style={{ ...hue(name), width: `${largest > 0n && category.spendingMinor > 0n ? Math.max(2, Number(category.spendingMinor * 100n / largest)) : 0}%` }} /></span></span>
      </Link></li>;
    })}</ul> : <Empty>Nothing spent yet.</Empty>}
  </Section>;
}
export function NextBills({ ribbon, locale, priceChanges, count }: { ribbon: Ribbon; locale: string; count: number; priceChanges: Awaited<ReturnType<typeof loadPriceChanges>> }) {
  const { shortMonth, money } = displayFormat(locale);
  const bills = ribbon.events.slice(0, count);
  return <Section title="Coming up" action={more("/money/recurring", "All bills")}>
    {bills.length ? <ul>{bills.map((bill, index) => {
      const change = priceChanges.get(`${bill.accountId}:${bill.name}`);
      return <li key={`${bill.date}:${index}`} className="-mx-2.5 flex min-h-12 items-center gap-3 px-2.5 text-sm">
        <span className="flex w-8 shrink-0 flex-col items-center leading-none"><span className="text-[15px] font-semibold">{Number(bill.date.slice(8))}</span><span className="mt-0.5 text-[10.5px] text-subtle">{shortMonth(bill.date)}</span></span>
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{bill.name}</span>{change && <span className={`block truncate text-xs ${change.changeMinor > 0n ? "text-warning" : "text-success"}`}>{change.changeMinor > 0n ? "Up" : "Down"} {money(change.changeMinor > 0n ? change.changeMinor : -change.changeMinor, change.currencyCode)}</span>}</span>
        <Amount minor={bill.minor} currency={ribbon.currency} locale={locale} />
      </li>;
    })}</ul> : <Empty action={<Link href="/money/recurring" className="font-medium text-foreground underline underline-offset-4">Add a bill</Link>}>Nothing planned in the next 30 days.</Empty>}
  </Section>;
}
type LatestRow = { id: string; posted_on: string; description: string | null; amount_minor: string; currency_code: string; status: string; kind: string; categories: { name: string } | null; merchants: { name: string } | null };
export async function Latest({ db, workspaceId, locale, today, count }: { db: Db; workspaceId: string; locale: string; today: string; count: number }) {
  const { data, error } = await db.from("transactions").select("id, posted_on, description, amount_minor::text, currency_code, status, kind, categories(name), merchants(name)")
    .eq("workspace_id", workspaceId).order("posted_on", { ascending: false }).order("id").limit(count);
  if (error) throw error;
  const rows = data as unknown as LatestRow[], { dayMonth } = displayFormat(locale);
  if (!rows.length) return null;
  return <Section title="Latest" action={more("/money/transactions", "All transactions")}>
    <ul>{rows.map(item => <li key={item.id}><Link href={`/money/transactions?transaction=${item.id}`} className={listRow}>
      <CategoryTile name={item.kind === "transfer" ? "Transfer" : item.categories?.name} />
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{item.merchants?.name ?? item.description ?? "Transaction"}</span>
        <span className="block truncate text-xs text-muted-foreground">{item.posted_on === today ? "Today" : dayMonth(item.posted_on)}{item.status === "pending" ? " · Pending" : ""}</span></span>
      <Amount minor={item.amount_minor} currency={item.currency_code} locale={locale} />
    </Link></li>)}</ul>
  </Section>;
}
export async function GoalsList({ db, workspaceId, currency, today, locale }: { db: Db; workspaceId: string; currency: string; today: string; locale: string }) {
  const [goals, allocations, rates] = await Promise.all([
    db.from("goals").select("id, name, target_minor::text, currency_code, target_date, recorded_saved_minor::text").eq("workspace_id", workspaceId).eq("status", "active").order("priority").limit(6),
    db.from("goal_allocations").select("goal_id, amount_minor::text, accounts(currency_code)").eq("workspace_id", workspaceId),
    loadRates(db, workspaceId, currency, { from: today, to: today }),
  ]);
  if (goals.error) throw goals.error;
  if (allocations.error) throw allocations.error;
  if (!goals.data.length) return null;
  const { money, monthYear } = displayFormat(locale);
  const reservations = allocations.data as unknown as { goal_id: string; amount_minor: string; accounts: { currency_code: string } | null }[];
  return <Section title="Goals" action={more("/plan/goals", "All goals")}>
    <ul>{(goals.data as unknown as { id: string; name: string; target_minor: string; currency_code: string; target_date: string | null; recorded_saved_minor: string | null }[]).map(goal => {
      const withoutRate = new Set<string>(), reserved = rateBook(rates, goal.currency_code).total(reservations.filter(item => item.goal_id === goal.id).map(item => [item.accounts?.currency_code ?? goal.currency_code, BigInt(item.amount_minor)]), today, withoutRate);
      const { savedMinor, share } = goalProgress(goal, withoutRate.size ? null : reserved);
      return <li key={goal.id}><Link href="/plan/goals" className={listRow}>
        <Ring share={share} />
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{goal.name}</span>{goal.target_date && <span className="block text-xs text-muted-foreground">{monthYear(goal.target_date)}</span>}</span>
        <span className="text-right">{savedMinor === null ? "—" : money(savedMinor, goal.currency_code)}<span className="block text-xs text-muted-foreground">of {money(goal.target_minor, goal.currency_code)}</span></span>
      </Link></li>;
    })}</ul>
  </Section>;
}

const WAYS = [
  { href: "/money/accounts?connect=bank#connected", icon: Landmark, title: "Connect a bank", detail: "Keeps itself up to date. 10 minutes, once." },
  { href: "/import", icon: FileUp, title: "Import a statement", detail: "A CSV or Excel file from your bank." },
] as const;
function Step({ done, title, children }: { done?: boolean; title: string; children?: ReactNode }) {
  return <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
    <span aria-hidden={!done} className={`grid size-5 shrink-0 place-items-center rounded-full ${done ? "bg-foreground text-background" : "border border-input"}`}>{done && <Check className="size-3" aria-label="Done" />}</span>
    <span className={`min-w-0 flex-1 ${done ? "text-muted-foreground" : "font-medium"}`}>{title}</span>{children}
  </li>;
}
export function FirstSteps({ steps: { ai, money } }: { steps: FirstRun }) {
  const rows = <ul className="divide-y divide-border">
    <Step done={ai !== "todo"} title={ai === "on" ? "AI is on" : ai === "skipped" ? "AI is off" : "Turn on AI to ask questions and sort payments"}>
      {ai === "todo" && <span className="flex items-center gap-1"><SkipAiSetup /><Link href="/settings#ai-access" className={outlineButton}>Turn on</Link></span>}
      {ai === "skipped" && <Link href="/settings#ai-access" className={ghostButton}>Turn on</Link>}
    </Step>
  </ul>;
  if (money) return <section aria-label="Get started">{rows}</section>;
  return <section aria-label="Get started" className="mx-auto max-w-3xl pt-[6vh]">
    <h2 className="display-figure max-w-[18ch] text-[clamp(2.5rem,6vw,4rem)] leading-[1.02]">All your money, <span className="highlighter whitespace-nowrap">in one place.</span></h2>
    <ul className="mt-12 grid gap-3 sm:grid-cols-2">{WAYS.map(({ href, icon: Icon, title, detail }) => <li key={href}>
      <Link href={href} className="group flex h-full min-h-44 flex-col justify-between rounded-2xl bg-muted p-5 transition-colors hover:bg-foreground hover:text-background">
        <span className="flex items-start justify-between"><Icon className="size-6" strokeWidth={1.6} aria-hidden="true" /><ArrowRight className="size-5 opacity-40 transition group-hover:translate-x-1 group-hover:opacity-100" aria-hidden="true" /></span>
        <span><span className="block text-lg font-semibold tracking-[-0.02em]">{title}</span><span className="mt-0.5 block text-sm opacity-70">{detail}</span></span></Link></li>)}</ul>
    <p className="mt-3 text-sm text-muted-foreground"><Link href="/money/accounts" className="underline-offset-4 hover:text-foreground hover:underline">Or add an account by hand</Link></p>
    <div className="mt-10">{rows}</div>
  </section>;
}

export function SourceCoverageDetails({ coverage, locale }: { coverage: SourceCoverage; locale?: string }) {
  const date = locale ? displayFormat(locale).date : (value: string) => value;
  const { scope } = coverage;
  const period = scope.from === "0001-01-01" ? `All recorded history up to ${date(scope.to)}` : `${date(scope.from)} to ${date(scope.to)}`;
  const unresolved = coverage.unresolvedSourceRows;
  return <details className="text-sm text-muted-foreground">
    <summary className="cursor-pointer select-none hover:text-foreground">How this was calculated</summary>
    <ul className="mt-3 space-y-2">
      <li>{period}{scope.currencyCode ? ` in ${scope.currencyCode}` : ", with each currency kept separate"}.</li>
      <li>Based on {coverage.includedRows} of {coverage.acceptedEffectiveRows} accepted transactions.</li>
      {scope.recordBasis && <li>Uses {scope.recordBasis === "manual_wealth" ? "valuations you entered by date" : "savings and goal reservations you entered by date"}.</li>}
      {coverage.observedSourceRows === null
        ? <li>Imported files were not checked for this result.</li>
        : <li>{unresolved === 0 ? "Every imported row is accounted for." : `${unresolved} imported ${unresolved === 1 ? "row still needs" : "rows still need"} review.`}</li>}
      <li>Gaps between statements are unknown, so these totals may be incomplete.</li>
    </ul>
  </details>;
}

type RecurringWorkspace = { id: string; timezone: string; locale: string };
const nothingNewWhenDetectionFails = () => false;
const detectRecurring = cache((supabase: SupabaseClient, workspace: RecurringWorkspace) => syncRecurringProposals({ supabase, workspace }).catch(nothingNewWhenDetectionFails));
export async function RecurringDetection({ supabase, workspace }: { supabase: SupabaseClient; workspace: RecurringWorkspace }) {
  return await detectRecurring(supabase, workspace) ? <RefreshPage /> : null;
}
