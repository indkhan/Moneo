import { Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { primaryButton } from "@/components/form-styles";
import { PageSections } from "@/components/customize/page-sections";
import { Skeleton } from "@/components/skeleton";
import { Drawer } from "@/components/ui/drawer";
import { Empty, Page, PageHeader, Section } from "@/components/ui/page";
import { Ring } from "@/components/ui/ring";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { calendarDate } from "@/lib/finance/calendar";
import { rateBook, type StoredRate } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { goalContributionProjection, goalProgress } from "@/lib/finance/goals";
import { cn } from "@/lib/utils";
import { GoalHistory } from "../history";
import { GoalForm, NewGoal, SetAside, type Allocation, type Goal } from "./goal-form";

export const metadata = { title: "Goals" };

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
type Account = { id: string; name: string; currency_code: string; type: string; archived_at: string | null };
const LIQUID = ["checking", "savings", "cash", "wallet"];

export default async function GoalsPage() {
  let context: Context;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { display_currency: currency, locale } = context.workspace;
  return <Page>
    <PageHeader path="/plan/goals" actions={<Drawer trigger={<><Plus className="size-4" aria-hidden="true" />Goal</>} triggerLabel="Add a goal" triggerClassName={primaryButton} title="New goal" hash="add-goal"><NewGoal currency={currency} locale={locale} /></Drawer>} />
    <Suspense fallback={<div role="status" className="grid gap-4 sm:grid-cols-2"><span className="sr-only">Loading…</span><Skeleton className="h-52 rounded-2xl" /><Skeleton className="h-52 rounded-2xl" /></div>}><Goals context={context} /></Suspense>
  </Page>;
}

async function Goals({ context }: { context: Context }) {
  const { supabase, workspace } = context, today = calendarDate(new Date(), workspace.timezone);
  const [goalRows, allocationRows, accountRows, rates] = await Promise.all([
    supabase.from("goals").select("id, name, target_minor::text, currency_code, target_date, priority, status, notes, version, planned_monthly_minor::text, contribution_starts_on, recorded_saved_minor::text, saved_as_of").eq("workspace_id", workspace.id).order("priority").order("created_at", { ascending: false }),
    supabase.from("goal_allocations").select("id, goal_id, account_id, amount_minor::text, version").eq("workspace_id", workspace.id),
    supabase.from("accounts").select("id, name, currency_code, type, archived_at").eq("workspace_id", workspace.id).order("name"),
    loadRates(supabase, workspace.id, workspace.display_currency, { from: today, to: today }),
  ]);
  const error = goalRows.error ?? allocationRows.error ?? accountRows.error;
  if (error) throw error;
  const goals = goalRows.data as Goal[], allocations = allocationRows.data as Allocation[], accounts = accountRows.data as Account[];
  const card = (goal: Goal) => <GoalCard key={goal.id} goal={goal} allocations={allocations.filter(item => item.goal_id === goal.id)} accounts={accounts} locale={workspace.locale} today={today} rates={rates} />;
  const active = goals.filter(goal => goal.status === "active"), rest = goals.filter(goal => goal.status !== "active");
  return <PageSections page="goals" context={context} sections={{
    active: active.length ? <ul className="grid gap-4 sm:grid-cols-2">{active.map(card)}</ul> : <Empty>Nothing to save for yet.</Empty>,
    inactive: rest.length > 0 && <Section title="Not active"><ul className="grid gap-4 opacity-75 sm:grid-cols-2">{rest.map(card)}</ul></Section>,
    edits: <Suspense fallback={null}><GoalHistory goals={goals} allocations={allocations} /></Suspense>,
  }} />;
}

function GoalCard({ goal, allocations, accounts, locale, today, rates }: { goal: Goal; allocations: Allocation[]; accounts: Account[]; locale: string; today: string; rates: StoredRate[] }) {
  const format = displayFormat(locale), money = (minor: bigint | string) => format.money(minor, goal.currency_code);
  const withoutRate = new Set<string>(), reserved = rateBook(rates, goal.currency_code).total(allocations.map(item => [accounts.find(account => account.id === item.account_id)?.currency_code ?? goal.currency_code, BigInt(item.amount_minor)]), today, withoutRate), comparable = !withoutRate.size;
  const { savedMinor, share } = goalProgress(goal, comparable ? reserved : null), monthly = BigInt(goal.planned_monthly_minor);
  const { completionDate, remainingMinor } = goalContributionProjection({ targetMinor: BigInt(goal.target_minor), savedMinor: goal.recorded_saved_minor === null ? null : BigInt(goal.recorded_saved_minor), monthlyMinor: monthly, startsOn: goal.contribution_starts_on }, today);
  const done = remainingMinor === 0n, late = !done && !!(goal.target_date && completionDate && completionDate > goal.target_date);
  const reservable = accounts.filter(account => allocations.some(item => item.account_id === account.id) || (goal.status === "active" && !account.archived_at && LIQUID.includes(account.type)));
  const facts = [goal.status !== "active" && goal.status.charAt(0).toUpperCase() + goal.status.slice(1), monthly > 0n && `${money(monthly)} a month`, comparable && reserved > 0n && `${money(reserved)} set aside`].filter(Boolean);
  return <li><Drawer title={goal.name} triggerLabel={`Edit ${goal.name}`} triggerClassName="flex size-full items-center gap-6 rounded-2xl border border-border p-6 text-left transition-colors hover:border-input hover:bg-muted/40" trigger={<>
    <span className="relative grid shrink-0 place-items-center"><Ring share={share} tone={late ? "stroke-warning" : "stroke-foreground"} className="size-24" /><span className="absolute text-[17px] font-semibold tracking-[-0.02em]">{share}%</span></span>
    <span className="min-w-0"><span className="block truncate text-[15px] font-semibold tracking-[-0.015em]">{goal.name}</span>
      <span className="mt-2 block"><span className="display-figure text-2xl">{savedMinor === null ? "—" : money(savedMinor)}</span><span className="text-sm text-muted-foreground"> of {money(goal.target_minor)}</span></span>
      {(done || completionDate || goal.target_date) && <span className={cn("mt-2 block text-[13px]", late ? "text-warning" : "text-muted-foreground")}>{done ? "Reached" : completionDate ? `Done ${format.monthYear(completionDate)}${goal.target_date ? late ? `, after ${format.monthYear(goal.target_date)}` : `, by ${format.monthYear(goal.target_date)}` : ""}` : `By ${format.monthYear(goal.target_date ?? today)}`}</span>}
      {facts.length > 0 && <span className="mt-0.5 block text-[13px] text-muted-foreground">{facts.join(" · ")}</span>}</span></>}>
    <GoalForm goal={goal} today={today} />
    {reservable.length > 0 && <div className="mt-9"><h3 className="mb-3 text-[15px] font-semibold">Set aside from</h3><SetAside goal={goal} accounts={reservable} allocations={allocations} /></div>}
  </Drawer></li>;
}
