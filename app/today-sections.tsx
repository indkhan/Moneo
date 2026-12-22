import Link from "next/link";
import { ArrowRight, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import type { Db } from "@/lib/database";
import type { loadPriceChanges } from "@/lib/finance/price-changes";
import type { loadHomeSpending } from "@/lib/finance/dashboard-spending";
import type { Ribbon } from "@/lib/finance/ribbon";
import type { HomeReview } from "@/lib/ai/home-review";
import type { OpenProposal } from "@/lib/ai/open-proposals";
import { displayFormat } from "@/lib/display-format";
import { Amount } from "@/components/ui/amount";
import { CategoryTile, hue } from "@/components/ui/category";
import { Empty, quietAction, Section } from "@/components/ui/page";

const row = "-mx-2.5 flex min-h-12 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors hover:bg-muted/70";
const more = (href: string, label: string) => <Link href={href} aria-label={label} className={quietAction}>All<ChevronRight className="size-3.5" aria-hidden="true" /></Link>;

export function InboxStrip({ count, review, proposals }: { count: number; review: HomeReview | null; proposals: OpenProposal[] | null }) {
  if (!count) return null;
  const recurring = proposals?.filter(proposal => proposal.kind === "recurring_edit").length ?? 0;
  const parts = [review?.uncategorized && `${review.uncategorized} to categorise`, recurring && `${recurring} possible ${recurring === 1 ? "bill" : "bills"}`, review?.findings.length && `${review.findings.length} to check`].filter(Boolean);
  return <Link href="/inbox" className="group flex min-h-12 items-center gap-3 rounded-xl bg-muted px-4 text-sm transition-colors hover:bg-accent">
    <span className="min-w-6 rounded-full bg-lime px-1.5 text-center text-xs font-semibold leading-6 text-[#14161a]">{count}</span>
    <span className="font-medium">Waiting for you</span><span className="min-w-0 truncate text-muted-foreground max-sm:hidden">{parts.join(" · ")}</span>
    <ArrowRight className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
  </Link>;
}

export async function MonthSpending({ data: pending, currency, locale }: { data: ReturnType<typeof loadHomeSpending>; currency: string; locale: string }) {
  const data = await pending, { money, month } = displayFormat(locale);
  const total = data.thisMonth.spendingMinor, largest = data.categories[0]?.spendingMinor ?? 0n;
  const pace = data.lastMonthToDate.spendingMinor, difference = total - pace;
  return <Section title={month(data.thisMonth.from)} action={more("/plan/spending", "All spending")}>
    <p className="flex flex-wrap items-baseline gap-x-2.5"><span className="display-figure text-2xl">{money(total, currency)}</span>
      {pace > 0n && difference !== 0n && <span className="text-[13px] text-muted-foreground">{money(difference < 0n ? -difference : difference, currency)} {difference < 0n ? "less" : "more"} than this time last month</span>}</p>
    {data.categories.length ? <ul className="mt-4">{data.categories.map(category => {
      const name = category.id ? data.categoryNames.get(category.id) : null;
      const params = new URLSearchParams({ from: data.thisMonth.from, to: data.thisMonth.to, ...category.id ? { category: category.id } : { category: "none" } });
      return <li key={category.id ?? "none"}><Link href={`/money/transactions?${params}`} className={row}>
        <CategoryTile name={name} />
        <span className="min-w-0 flex-1"><span className="flex justify-between gap-3"><span className="truncate font-medium">{name ?? "Uncategorised"}</span><Amount minor={category.spendingMinor} currency={currency} locale={locale} plain /></span>
          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted"><span className={name ? "hue-fill block h-full rounded-full" : "block h-full rounded-full bg-subtle"} style={{ ...hue(name), width: `${largest > 0n ? Math.max(2, Number(category.spendingMinor * 100n / largest)) : 0}%` }} /></span></span>
      </Link></li>;
    })}</ul> : <Empty>Nothing spent yet.</Empty>}
  </Section>;
}

export function NextBills({ ribbon, locale, priceChanges }: { ribbon: Ribbon; locale: string; priceChanges: Awaited<ReturnType<typeof loadPriceChanges>> }) {
  const { shortMonth, money } = displayFormat(locale);
  const bills = ribbon.events.slice(0, 6);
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

export async function Latest({ db, workspaceId, locale, today }: { db: Db; workspaceId: string; locale: string; today: string }) {
  const { data, error } = await db.from("transactions").select("id, posted_on, description, amount_minor::text, currency_code, status, kind, categories(name), merchants(name)")
    .eq("workspace_id", workspaceId).order("posted_on", { ascending: false }).order("id").limit(6);
  if (error) throw error;
  const rows = data as unknown as LatestRow[], { dayMonth } = displayFormat(locale);
  if (!rows.length) return null;
  return <Section title="Latest" action={more("/money/transactions", "All transactions")}>
    <ul>{rows.map(item => <li key={item.id}><Link href={`/money/transactions?transaction=${item.id}`} className={row}>
      <CategoryTile name={item.kind === "transfer" ? "Transfer" : item.categories?.name} />
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{item.merchants?.name ?? item.description ?? "Transaction"}</span>
        <span className="block truncate text-xs text-muted-foreground">{item.posted_on === today ? "Today" : dayMonth(item.posted_on)}{item.status === "pending" ? " · Pending" : ""}</span></span>
      <Amount minor={item.amount_minor} currency={item.currency_code} locale={locale} />
    </Link></li>)}</ul>
  </Section>;
}

export async function GoalsList({ db, workspaceId, locale }: { db: Db; workspaceId: string; locale: string }) {
  const [goals, allocations] = await Promise.all([
    db.from("goals").select("id, name, target_minor::text, currency_code, target_date").eq("workspace_id", workspaceId).eq("status", "active").order("priority").limit(6),
    db.from("goal_allocations").select("goal_id, amount_minor::text, accounts(currency_code)").eq("workspace_id", workspaceId),
  ]);
  if (goals.error) throw goals.error;
  if (allocations.error) throw allocations.error;
  if (!goals.data.length) return null;
  const { money, monthYear } = displayFormat(locale);
  const reservations = allocations.data as unknown as { goal_id: string; amount_minor: string; accounts: { currency_code: string } | null }[];
  return <Section title="Goals" action={more("/plan/goals", "All goals")}>
    <ul>{(goals.data as unknown as { id: string; name: string; target_minor: string; currency_code: string; target_date: string | null }[]).map(goal => {
      const mine = reservations.filter(item => item.goal_id === goal.id), target = BigInt(goal.target_minor);
      const comparable = mine.every(item => item.accounts?.currency_code === goal.currency_code), saved = mine.reduce((sum, item) => sum + BigInt(item.amount_minor), 0n);
      const share = comparable && target > 0n ? Math.min(100, Number(saved * 100n / target)) : 0;
      return <li key={goal.id}><Link href="/plan/goals" className={row}>
        <GoalRing share={share} />
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{goal.name}</span>{goal.target_date && <span className="block text-xs text-muted-foreground">{monthYear(goal.target_date)}</span>}</span>
        <span className="text-right">{comparable ? money(saved, goal.currency_code) : "—"}<span className="block text-xs text-muted-foreground">of {money(goal.target_minor, goal.currency_code)}</span></span>
      </Link></li>;
    })}</ul>
  </Section>;
}

export function GoalRing({ share, className = "size-8" }: { share: number; className?: string }) {
  const around = 2 * Math.PI * 15;
  return <svg aria-hidden="true" viewBox="0 0 36 36" className={`shrink-0 -rotate-90 ${className}`}><circle cx="18" cy="18" r="15" fill="none" strokeWidth="4.5" className="stroke-muted" />
    {share > 0 && <circle cx="18" cy="18" r="15" fill="none" strokeWidth="4.5" strokeLinecap="round" className="stroke-foreground" strokeDasharray={`${around * share / 100} ${around}`} />}</svg>;
}

export function Columns({ children }: { children: ReactNode }) {
  return <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2">{children}</div>;
}
