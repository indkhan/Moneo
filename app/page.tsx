import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Phone } from "lucide-react";
import { CardSkeleton, HomeCard } from "@/components/cards/home-card";
import { IntentLink } from "@/components/intent-link";
import { RecurringDetection } from "@/components/recurring-detection";
import { MoneyRibbon } from "@/components/money-ribbon";
import { Skeleton } from "@/components/skeleton";
import { Page, Section } from "@/components/ui/page";
import { PageSections } from "@/components/customize/page-sections";
import { aiConfigured } from "@/lib/ai/configured";
import { loadReview, loadWaitingCards } from "@/lib/ai/inbox-cards";
import type { QueryShared } from "@/lib/ai/artifact-data";
import { requireWorkspace } from "@/lib/auth";
import { awaitedLater } from "@/lib/awaited-later";
import { optionsOf, startHref } from "@/lib/customize/layout";
import { loadCustomization } from "@/lib/customize/store";
import { displayFormat } from "@/lib/display-format";
import { calendarDate } from "@/lib/finance/calendar";
import { CARD_SMALLEST, cardIdFromKey, cardWidgetKey, homeLayout, suggestedCells, widgetCells, type Cells } from "@/lib/finance/dashboard";
import { loadHomeSpending } from "@/lib/finance/dashboard-spending";
import { describeOutdated } from "@/lib/finance/format";
import { evaluatePlanForWorkspace } from "@/lib/finance/model";
import { dayRange, firstRealValue, loadWealthEvents, monthEnds } from "@/lib/finance/net-worth";
import { checksNotice, loadImportStates, loadRepaymentLinks, netWorthFindings } from "@/lib/finance/net-worth-checks";
import { convertedNetWorth, currenciesWithoutRate, loadNetWorthEvidence, netWorthModel } from "@/lib/finance/net-worth-source";
import { rateBook } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { loadPriceChanges } from "@/lib/finance/price-changes";
import { buildRibbon } from "@/lib/finance/ribbon";
import { loadSharedPeopleMovements } from "@/lib/finance/shared-expenses";
import { loadSourceCoverageMetadata } from "@/lib/finance/source-coverage";
import { loadWealthItems } from "@/lib/finance/wealth";
import { loadFirstRun } from "@/lib/first-run";
import { loadInboxCount, loadOpenPaybacks } from "@/lib/inbox-count";
import type { ScalablePortfolio } from "@/lib/scalable/portfolio";
import { currentBalanceEvidence } from "@/lib/shell-data";
import { loadSyncProblems } from "@/lib/sync-problems";
import { FirstSteps } from "./first-steps";
import { HomeGrid } from "./home-grid";
import { HomeNotices } from "./home-notices";
import { HomeOrganize } from "./home-organize";
import { loadInsightEvidence, WeeklyBriefing } from "./insights/panel";
import { MissingRates } from "./plan/currency/missing-rates";
import { GoalsList, InboxStrip, Latest, MonthSpending, NextBills } from "./today-sections";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
const billsShowNoPriceChangeWhenLookupFails = (): Awaited<ReturnType<typeof loadPriceChanges>> => new Map();

export default async function Today({ searchParams }: { searchParams?: Promise<{ layout?: string; home?: string }> } = {}) {
  const params = await searchParams, resetLayout = params?.layout === "reset";
  let context: Context;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const start = params?.home || params?.layout ? null : startHref((await loadCustomization()).document);
  if (start) redirect(start);
  const { supabase, workspace } = context;
  const { weekday, longDate, dayMonth } = displayFormat(workspace.locale, workspace.timezone);
  const today = calendarDate(new Date(), workspace.timezone);
  return <Page>
    <header className="mb-7 flex items-center justify-between gap-4">
      <h1 className="page-title">{weekday(today)}{" "}<span className="ml-1.5 font-normal text-muted-foreground/80"><span className="sm:hidden">{dayMonth(today)}</span><span className="max-sm:hidden">{longDate(today)}</span></span></h1>
      <IntentLink href="/ai?conversation=new&call=1" aria-label="Call Moneo" title="Call Moneo" className="grid size-9 place-items-center rounded-full border border-input text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><Phone className="size-4" aria-hidden="true" /></IntentLink>
    </header>
    <Suspense fallback={<TodaySkeleton />}><TodayBody context={context} today={today} resetLayout={resetLayout} /></Suspense>
    <Suspense fallback={null}><RecurringDetection supabase={supabase} workspace={workspace} /></Suspense>
  </Page>;
}

function TodaySkeleton() {
  return <div role="status"><span className="sr-only">Loading…</span><div className="flex gap-10"><Skeleton className="h-16 w-44" /><Skeleton className="h-16 w-44" /><Skeleton className="h-16 w-36" /></div><Skeleton className="mt-7 h-[245px]" />
    <div className="mt-10 grid gap-14 lg:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div></div>;
}

async function TodayBody({ context, today, resetLayout }: { context: Context; today: string; resetLayout: boolean }) {
  const { supabase, workspace } = context;
  const { display_currency: currency, locale } = workspace;
  const steps = await loadFirstRun(supabase, workspace.id, aiConfigured().catch(() => true));
  if (!steps.money) return <FirstSteps steps={steps} />;
  const { document } = await loadCustomization(), ribbonOptions = optionsOf(document, "today", "money");

  const balances = currentBalanceEvidence(), allWealth = loadWealthItems(supabase, workspace.id, true), people = loadSharedPeopleMovements(supabase, workspace.id);
  const activeWealth = awaitedLater(allWealth.then(items => items.filter(item => !item.removed_at)));
  const projection = awaitedLater(evaluatePlanForWorkspace(supabase, workspace, 30, undefined, { balanceEvidence: balances, wealth: activeWealth, sourceMetadata: loadSourceCoverageMetadata(supabase, workspace.id, true), people }));
  const model = awaitedLater(loadNetWorthEvidence(supabase, workspace, { balances, items: allWealth, events: loadWealthEvents(supabase, workspace.id), people }).then(evidence => ({ evidence, worth: netWorthModel(evidence) })));
  const since = monthEnds(today, 12)[0] ?? today;
  const converted = awaitedLater(Promise.all([model, loadRates(supabase, workspace.id, currency, { from: since, to: today })]).then(([{ worth }, rates]) => { const book = rateBook(rates, currency); return { book, ...convertedNetWorth(worth, book) }; }));
  const ribbon = awaitedLater(Promise.all([model, converted, projection]).then(([{ evidence, worth }, total, plan]) => buildRibbon({ today, points: worth.points(dayRange(since, today)), book: total.book,
    accountCurrencies: new Map(evidence.balances.accounts.map(account => [account.id, account.currency_code])), worthNowMinor: total.convertedCount ? total.totalMinor : null, worthMonthChangeMinor: worth.monthSplit(total.book)?.changeMinor ?? null, plan: plan.input })));
  const names = awaitedLater(balances.then(evidence => new Map(evidence.accounts.map(account => [account.id, account.name]))));

  async function waiting() {
    const [count, paybacks, review, proposals] = await Promise.all([loadInboxCount(supabase, workspace.id), loadOpenPaybacks(supabase, workspace.id), loadReview(supabase, workspace.id), loadWaitingCards(supabase, workspace.id)]);
    return <InboxStrip count={count} paybacks={paybacks.length} review={review} proposals={proposals} />;
  }
  async function money() {
    const [drawn, known, { missingInputs }] = await Promise.all([ribbon, names, converted]);
    return <><MoneyRibbon key={`${ribbonOptions.text("figure")}${ribbonOptions.text("period")}`} ribbon={drawn} locale={locale} figure={ribbonOptions.text("figure") as "cash" | "worth" | "free"} period={ribbonOptions.number("period")} />
      {drawn.leftOut.length > 0 && <p className="-mt-1 text-xs text-warning"><IntentLink href="/money/accounts#needs-balance" className="underline-offset-2 hover:underline">Without {drawn.leftOut.map(id => known.get(id) ?? "an account").join(", ")}: no balance yet</IntentLink></p>}
      <MissingRates currencies={currenciesWithoutRate(missingInputs)} to={currency} className="mt-1" /></>;
  }
  async function bills() {
    const [drawn, priceChanges] = await Promise.all([ribbon, loadPriceChanges(supabase, workspace.id).catch(billsShowNoPriceChangeWhenLookupFails)]);
    return <NextBills ribbon={drawn} locale={locale} priceChanges={priceChanges} count={optionsOf(document, "today", "bills").number("rows")} />;
  }
  async function headsUp() {
    const [plan, { missingInputs }, known, wealth] = await Promise.all([projection, converted, names, activeWealth]);
    return <WeeklyBriefing db={supabase} workspaceId={workspace.id} currency={currency} today={today} settings={context.settings} projection={plan} missingInputs={missingInputs} names={known} wealth={wealth}
      evidence={loadInsightEvidence(supabase, workspace.id, currency, today)} />;
  }
  async function notices() {
    const [{ evidence, worth }, syncProblems, imports, portfolios, repayments] = await Promise.all([model, loadSyncProblems(supabase, workspace.id), loadImportStates(supabase, workspace.id),
      supabase.from("scalable_connections").select("portfolio").eq("workspace_id", workspace.id).in("status", ["active", "expired", "error"]).not("portfolio", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      loadRepaymentLinks(supabase, workspace.id)]);
    const portfolio = (portfolios.data?.portfolio ?? null) as ScalablePortfolio | null;
    const checks = checksNotice(netWorthFindings({ accounts: worth.accounts, snapshots: evidence.balances.snapshots, ledger: evidence.balances.ledger, timeZone: workspace.timezone, locale, portfolio, imports, repayments,
      lastCalculated: evidence.scalable.rows.at(-1) ?? null, firstReal: firstRealValue(worth.valuations, evidence.scalable.knownIds, worth.firstReal, portfolio?.currency ?? currency), movedOnBoundaryMinor: worth.movedOnBoundaryMinor }));
    const { outdated } = worth.dated;
    return <HomeNotices notices={[...(outdated.length ? [{ text: describeOutdated(outdated, displayFormat(locale, workspace.timezone).date), href: "/money/wealth", action: "Update" }] : []),
      ...syncProblems.map(text => ({ text, href: "/money/accounts#connected", action: "Fix" })), ...(checks ? [{ text: checks, href: "/money/wealth", action: "See" }] : [])]} />;
  }

  return <>
    {steps.show && <div className="mb-9"><FirstSteps steps={steps} /></div>}
    <PageSections page="today" context={context} sections={{
      money: <Suspense fallback={<><Skeleton className="h-20 w-2/3" /><Skeleton className="mt-7 h-[245px]" /></>}>{awaitedLater(money())}</Suspense>,
      waiting: <><Suspense fallback={null}><HomeOrganize db={supabase} workspace={workspace} /></Suspense><Suspense fallback={<Skeleton className="h-12 rounded-xl" />}>{awaitedLater(waiting())}</Suspense></>,
      month: <Suspense fallback={<Skeleton className="h-80" />}><MonthSpending data={awaitedLater(loadHomeSpending(supabase, workspace.id, currency, today))} currency={currency} locale={locale} /></Suspense>,
      bills: <Suspense fallback={<Skeleton className="h-80" />}>{awaitedLater(bills())}</Suspense>,
      briefing: <Suspense fallback={null}>{awaitedLater(headsUp())}</Suspense>,
      latest: <Suspense fallback={<Skeleton className="h-80" />}><Latest db={supabase} workspaceId={workspace.id} locale={locale} today={today} count={optionsOf(document, "today", "latest").number("rows")} /></Suspense>,
      goals: <Suspense fallback={null}><GoalsList db={supabase} workspaceId={workspace.id} currency={currency} today={today} locale={locale} /></Suspense>,
      pinned: <Suspense fallback={null}><Pinned context={context} resetLayout={resetLayout} /></Suspense>,
    }} />
    <Suspense fallback={null}>{awaitedLater(notices())}</Suspense>
  </>;
}

async function Pinned({ context, resetLayout }: { context: Context; resetLayout: boolean }) {
  const { supabase, workspace } = context;
  const [layout, pinned] = await Promise.all([
    supabase.from("dashboard_layouts").select("items, version, cells, custom").eq("workspace_id", workspace.id).maybeSingle(),
    supabase.from("artifact_cards").select("id, artifact_id, title, published_version, artifacts!inner(deleted_at)").eq("workspace_id", workspace.id).is("deleted_at", null).is("artifacts.deleted_at", null).not("published_version", "is", null),
  ]);
  if (layout.error) throw layout.error;
  if (pinned.error) throw pinned.error;
  if (!pinned.data.length) return null;
  const versions = await supabase.from("artifact_card_versions").select("card_id, suggested_w, suggested_h").eq("workspace_id", workspace.id)
    .or(pinned.data.map(card => `and(card_id.eq.${card.id},version.eq.${card.published_version})`).join(","));
  if (versions.error) throw versions.error;
  const saved = homeLayout(layout.data);
  if (!saved) return <Section title="Pinned"><p role="alert" className="text-sm text-danger">The saved layout can’t be read. <IntentLink href="/?layout=reset" className="underline">Reset it</IntentLink></p></Section>;
  const suggested = new Map(versions.data.map(version => [version.card_id, version]));
  const cards = new Map(pinned.data.map(card => [cardWidgetKey(card.id), card]));
  const items = saved.items.filter(key => cards.has(key)), keys = [...cards.keys()];
  const defaults: Record<string, Cells> = Object.fromEntries([...cards].map(([key, card]) => [key, suggestedCells(suggested.get(card.id) ?? null)]));
  const shared: QueryShared = {};
  return <HomeGrid editable version={saved.version} items={items} custom={saved.custom} defaults={defaults} resetLayout={resetLayout}
    cells={Object.fromEntries(keys.map(key => [key, widgetCells(key, saved.cells, defaults[key])]))} labels={Object.fromEntries([...cards].map(([key, card]) => [key, card.title]))}
    smallest={Object.fromEntries(keys.map(key => [key, CARD_SMALLEST]))}
    widgets={Object.fromEntries(items.flatMap(key => { const card = cards.get(key); return card ? [[key, <Suspense key={key} fallback={<CardSkeleton title={card.title} />}>
      <HomeCard card={card} context={context} shared={shared} ask={`/ai/library/${card.artifact_id}?tab=cards&card=${cardIdFromKey(key)}`} /></Suspense>]] : []; }))} />;
}
