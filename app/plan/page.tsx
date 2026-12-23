import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { ForecastChart } from "@/components/forecast-chart";
import { segment, segmentedGroup } from "@/components/segmented";
import { Skeleton } from "@/components/skeleton";
import { CoverageNote } from "@/components/coverage-note";
import { PageSections } from "@/components/customize/page-sections";
import { Amount } from "@/components/ui/amount";
import { Figure, Figures } from "@/components/ui/figure";
import { Empty, listRow, Page, PageHeader, quietAction, Section } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { resolveBalances } from "@/lib/finance/balances";
import { calendarDate } from "@/lib/finance/calendar";
import { accountLiquidity, availableToSpend, forecastDaily, usableForecastInput } from "@/lib/finance/calculations";
import { evaluatePlanForWorkspace } from "@/lib/finance/model";
import { optionsOf } from "@/lib/customize/layout";
import { loadCustomization } from "@/lib/customize/store";
import { cn } from "@/lib/utils";
import { AccountPanel, planLiquidity, type LiquidityParams } from "./account-headroom";
import { forecastBlockers, ForecastBlockers } from "./blockers";
import { ScenarioHistory } from "./history";
import { ForecastPreferenceEditor } from "./preferences";
import { ScenarioChanges, ScenarioTabs } from "./what-if";

export const metadata = { title: "Forecast" };

type Plan = Awaited<ReturnType<typeof evaluatePlanForWorkspace>>;
type Workspace = Awaited<ReturnType<typeof requireWorkspace>>;
function fromUsableAccounts(plan: Plan): Plan {
  const { input, excluded } = usableForecastInput(plan.input);
  return excluded.length ? { ...plan, input, forecast: forecastDaily(input), available: availableToSpend(input), liquidity: accountLiquidity(input) } : plan;
}

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
const HORIZONS = [[7, "1W"], [30, "1M"], [90, "3M"], [180, "6M"], [365, "1Y"]] as const;

const planHref = (params: LiquidityParams, change: LiquidityParams = {}) => {
  const query = new URLSearchParams(Object.entries({ ...params, ...change }).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  return `/plan${query.size ? `?${query}` : ""}`;
};
const noAccount = { account: undefined, fundingFrom: undefined, fundingDate: undefined, funding: undefined };

export default async function PlanPage({ searchParams }: { searchParams: Promise<LiquidityParams> }) {
  let context: Context;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const params = await searchParams;
  const requested = z.coerce.number().int().min(1).max(365).safeParse(params.horizon ?? 30);
  const horizon = requested.success ? requested.data : 30;
  return <Page>
    <PageHeader path="/plan" actions={<><nav aria-label="Forecast length" className={segmentedGroup}>{HORIZONS.map(([days, label]) => <Link key={days} href={planHref(params, { horizon: String(days) })} scroll={false} aria-label={`${days} days`} aria-current={days === horizon ? "page" : undefined} className={segment(days === horizon)}>{label}</Link>)}</nav>
      <span id="forecast-settings" className="contents"><Suspense fallback={null}><Settings context={context} horizon={horizon} /></Suspense></span></>} />
    {!requested.success && <p role="alert" className="mb-6 text-sm text-warning">A forecast runs from 1 to 365 days. Showing 30.</p>}
    <Suspense key={`${horizon}:${params.scenario ?? ""}`} fallback={<div role="status"><span className="sr-only">Loading…</span><Skeleton className="h-9 w-64 rounded-full" /><Skeleton className="mt-8 h-20 w-96 max-w-full" /><Skeleton className="mt-8 h-64" /><div className="mt-12 grid gap-14 lg:grid-cols-2"><Skeleton className="h-80" /><Skeleton className="h-80" /></div></div>}>
      <Forecast context={context} params={params} horizon={horizon} /></Suspense>
  </Page>;
}

async function Settings({ context: { supabase, workspace }, horizon }: { context: Context; horizon: number }) {
  const [plan, accounts] = await Promise.all([evaluatePlanForWorkspace(supabase, workspace, horizon), supabase.from("accounts").select("id, name, type").eq("workspace_id", workspace.id).is("archived_at", null).order("name")]);
  if (accounts.error) throw accounts.error;
  return <ForecastPreferenceEditor preferences={plan.preferences} version={plan.preferencesVersion} accounts={accounts.data} today={calendarDate(new Date(), workspace.timezone)} coverage={plan.sourceCoverage} />;
}

async function Forecast({ context, params: given, horizon }: { context: Context; params: LiquidityParams; horizon: number }) {
  const { supabase, workspace } = context, shown = optionsOf((await loadCustomization()).document, "forecast", "upcoming").number("rows");
  const [realPlan, accountRows, scenarioRows] = await Promise.all([
    evaluatePlanForWorkspace(supabase, workspace, horizon),
    supabase.from("accounts").select("id, name, currency_code, type, archived_at").eq("workspace_id", workspace.id).order("name"),
    supabase.from("scenarios").select("id, name, description, version").eq("workspace_id", workspace.id).is("removed_at", null).order("created_at", { ascending: false }),
  ]);
  if (accountRows.error) throw accountRows.error;
  if (scenarioRows.error) throw scenarioRows.error;
  const { locale } = workspace, { money, dayMonth, longDate, dateTime } = displayFormat(locale, workspace.timezone), today = calendarDate(new Date(), workspace.timezone);
  const names = new Map(accountRows.data.map(account => [account.id, account.name])), activeAccounts = accountRows.data.filter(account => !account.archived_at);
  const scenario = scenarioRows.data.find(item => item.id === given.scenario);
  const params: LiquidityParams = { ...given, horizon: String(horizon), scenario: scenario?.id };
  const realUsable = fromUsableAccounts(realPlan);
  const full = scenario ? await evaluatePlanForWorkspace(supabase, workspace, horizon, scenario.id) : realPlan;
  const usable = scenario ? fromUsableAccounts(full) : realUsable, input = usable.input, code = input.currencyCode;
  const leftOut = full.input.accounts.filter(account => !input.accounts.some(used => used.id === account.id));
  const result = planLiquidity(input, params), { liquidity, forecast } = result;
  const blockers = forecastBlockers([...(full.input.missingInputs ?? []), ...leftOut.filter(account => account.availableMinor == null && account.balanceMinor === null).map(account => `balance:${account.id}`), ...(liquidity.status === "unavailable" ? liquidity.missingInputs : [])], full.input.accounts, names);
  const days = forecast.status === "available" ? forecast.days : [], last = days.at(-1);
  const baseline = scenario && realUsable.forecast.status === "available" ? { days: realUsable.forecast.days, spare: realUsable.available.status === "available" ? realUsable.available.amountMinor : null } : undefined;
  const signed = (minor: bigint) => `${minor > 0n ? "+" : ""}${money(minor, code)}`;
  const within = new Set(days.map(day => day.date));
  const movements = [...input.events, ...(input.scenarioEvents ?? [])].filter(event => within.has(event.date) && event.expectedMinor !== 0n).sort((a, b) => a.date.localeCompare(b.date));
  const planned = movements.filter(event => event.source !== "estimated" || event.name);
  const row = (event: (typeof movements)[number], index: number) => <li key={index} className="-mx-2.5 flex min-h-12 items-center gap-3 px-2.5 text-sm">
    <span className="w-14 shrink-0 text-[13px] text-muted-foreground">{dayMonth(event.date)}</span>
    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{event.name ?? "Everyday spending"}</span><span className="block truncate text-xs text-muted-foreground">{names.get(event.accountId) ?? "Account"}{event.source === "scenario" ? " · What if" : ""}</span></span>
    <Amount minor={event.expectedMinor} currency={code} locale={locale} /></li>;
  const balances = params.account ? resolveBalances(realPlan.calculationEvidence.balances.accounts, realPlan.calculationEvidence.balances.snapshots, realPlan.calculationEvidence.balances.ledger, realPlan.asOf, workspace.timezone) : [];
  const chosen = balances.find(item => item.id === params.account);

  return <>
    <ScenarioTabs scenarios={scenarioRows.data} selected={scenario} href={id => planHref(params, { scenario: id })} />
    {given.scenario && !scenario && <p role="status" className="mb-6 text-sm text-muted-foreground">That what-if was removed.</p>}
    <PageSections page="forecast" context={context} sections={{
    outlook: liquidity.status === "available" && last && <><Figures>
      <Figure label="Free to spend" value={money(liquidity.aggregate.amountMinor, code)} highlight note={baseline && baseline.spare !== null ? `${signed(liquidity.aggregate.amountMinor - baseline.spare)} against your plan` : `Tightest on ${dayMonth(liquidity.aggregate.limitingDate)}`} />
      <Figure label={longDate(last.date)} value={money(last.expectedMinor, code)} note={baseline?.days.at(-1) ? `${signed(last.expectedMinor - baseline.days.at(-1)!.expectedMinor)} against your plan` : last.conservativeMinor !== last.optimisticMinor ? `${money(last.conservativeMinor, code)} to ${money(last.optimisticMinor, code)}` : undefined} />
    </Figures>
      {liquidity.workspaceBufferPressureMinor > 0n && <p role="alert" className="mt-4 text-sm text-warning">{money(liquidity.workspaceBufferPressureMinor, code)} of your safety buffer is used by {dayMonth(liquidity.aggregate.limitingDate)}.</p>}
      <div className="mt-7"><ForecastChart currency={code} locale={locale} lowest={liquidity.aggregate.limitingDate} days={days.map(day => ({ date: day.date, expected: day.expectedMinor.toString(), low: day.conservativeMinor.toString(), high: day.optimisticMinor.toString() }))}
        movements={planned.map(event => ({ date: event.date, name: event.name ?? "Planned", minor: event.expectedMinor.toString() }))} compare={baseline && { name: "As planned", values: baseline.days.map(day => day.expectedMinor.toString()) }} /></div></>,
    problems: (leftOut.length > 0 || blockers.length > 0) && <div className="space-y-3">{leftOut.length > 0 && <CoverageNote counted={input.accounts.length} total={full.input.accounts.length} />}
      {blockers.length > 0 && <ForecastBlockers blockers={blockers} unavailable={liquidity.status === "unavailable"} />}</div>,
    changes: scenario && <ScenarioChanges scenario={scenario} accounts={activeAccounts} today={today} />,
    upcoming: <Section title="Coming up" action={<Link href="/money/recurring" className={quietAction}>Bills<ChevronRight className="size-3.5" aria-hidden="true" /></Link>}>
          {planned.length ? <ul>{planned.slice(0, shown).map(row)}</ul> : <Empty action={<Link href="/money/recurring?add=1" className="font-medium text-foreground underline underline-offset-4">Add a bill</Link>}>Nothing planned.</Empty>}
          {planned.length > shown && <details className="group"><summary className={cn(quietAction, "-ml-2 mt-1 cursor-pointer list-none group-open:hidden")}>{planned.length - shown} more</summary><ul>{planned.slice(shown).map(row)}</ul></details>}
        </Section>,
    accounts: liquidity.status === "available" && <Section title="Free by account" id="accounts"><ul>{liquidity.accounts.map(account => <li key={account.accountId}><Link href={planHref(params, { ...noAccount, account: account.accountId })} scroll={false} aria-current={account.accountId === params.account ? "true" : undefined} className={cn(listRow, account.accountId === params.account && "bg-muted")}>
          <span className="min-w-0 flex-1"><span className="block truncate font-medium">{names.get(account.accountId) ?? "Account"}</span><span className={cn("block text-xs", account.shortfallMinor > 0n ? "font-medium text-danger" : "text-muted-foreground")}>{account.shortfallMinor > 0n ? `Short ${money(account.shortfallMinor, code)} from ${dayMonth(account.firstShortfallDate ?? account.limitingDate)}` : `Tightest on ${dayMonth(account.limitingDate)}`}</span></span>
          <span className={cn(account.amountMinor < 0n && "text-danger")}>{money(account.amountMinor, code)}</span><ChevronRight className="size-4 text-subtle" aria-hidden="true" /></Link></li>)}</ul></Section>,
    people: realPlan.peopleOwed.byCurrency.length > 0 && <Section title="Not counted"><ul>{realPlan.peopleOwed.byCurrency.flatMap(row => ([["Owed to you", row.owedToYouMinor], ["You owe", row.youOweMinor]] as const).filter(([, minor]) => BigInt(minor) > 0n).map(([label, minor]) =>
          <li key={`${label}${row.currencyCode}`}><Link href="/money/wealth#lent-to-people" className={listRow}><span className="flex-1 font-medium">{label}</span><span>{money(minor, row.currencyCode)}</span><ChevronRight className="size-4 text-subtle" aria-hidden="true" /></Link></li>))}</ul></Section>,
    days: days.length > 0 && <details className="text-sm"><summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">Every day</summary>
        <div className="mt-2 max-h-96 overflow-auto"><table className="w-full max-w-2xl text-right"><caption className="sr-only">Expected, lowest and highest cash for each day</caption>
          <thead className="sticky top-0 bg-background text-[13px] text-muted-foreground"><tr><th scope="col" className="py-2 text-left font-normal">Day</th><th scope="col" className="font-normal">Expected</th><th scope="col" className="font-normal">Low</th><th scope="col" className="pr-2 font-normal">High</th></tr></thead>
          <tbody className="divide-y divide-border">{days.map(day => <tr key={day.date}><th scope="row" className="py-1.5 text-left font-normal">{dayMonth(day.date)}</th><td>{money(day.expectedMinor, code)}</td><td>{money(day.conservativeMinor, code)}</td><td className="pr-2">{money(day.optimisticMinor, code)}</td></tr>)}</tbody></table></div></details>,
    edits: <Suspense fallback={null}><ScenarioHistory /></Suspense>,
    }} />
    {params.account && <AccountPanel key={params.account} input={input} params={{ ...params, account: params.account }} names={names} locale={locale} today={today} result={result} closeHref={planHref(params, noAccount)}
      balance={chosen?.balance.amount_minor != null ? `${money(chosen.balance.amount_minor, chosen.currency_code)} now${chosen.balance.as_of ? ` · ${dateTime(chosen.balance.as_of)}` : ""}` : undefined} />}
  </>;
}
