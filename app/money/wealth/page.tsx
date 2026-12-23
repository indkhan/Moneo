import type { SupabaseClient } from "@supabase/supabase-js";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageSections } from "@/components/customize/page-sections";
import { SafeForm } from "@/components/safe-form";
import { SkeletonCard } from "@/components/skeleton";
import { InBase } from "@/components/ui/in-base";
import { Empty, listRow, Page, PageHeader, quietAction, Section } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { loadBalanceEvidence } from "@/lib/finance/balances";
import { calendarDate } from "@/lib/finance/calendar";
import { describeMissingInputs, formatMoney } from "@/lib/finance/format";
import { rateBook } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { firstRealValue, loadWealthEvents } from "@/lib/finance/net-worth";
import { loadImportStates, loadRepaymentLinks, netWorthFindings } from "@/lib/finance/net-worth-checks";
import { convertedNetWorth, currenciesWithoutRate, loadNetWorthEvidence, netWorthModel } from "@/lib/finance/net-worth-source";
import { isLoanLine } from "@/lib/finance/shared-expense-types";
import { listExpensePersonAccounts, listLoanRepayments, listPersonLines, listSharedExpensePeople, listSharedPaybackAllocations, listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { loadWealthItems } from "@/lib/finance/wealth";
import { worthDates, worthHistory } from "@/lib/finance/worth-history";
import { chartedIsins } from "@/lib/scalable/charts";
import { scalableItemId, type ScalablePortfolio } from "@/lib/scalable/portfolio";
import { scalablePortfolioHistory } from "@/lib/scalable/portfolio-history";
import { valueHistoryView } from "@/lib/scalable/value-history";
import { MissingRates } from "../../plan/currency/missing-rates";
import { groupSharesByPerson } from "../shared-expenses/share-view";
import { undoWealthEventSafely } from "./actions";
import { AddWealth } from "./add-wealth";
import { WealthForm } from "./form";
import { Investments } from "./investments";
import { WealthItemRow, type FormChoices } from "./items";
import { LoanForm } from "./loan-form";
import { NetWorthProblems } from "./net-worth-problems";
import { People } from "./people";
import { PortfolioPanel, PositionPanel } from "./position";
import { WorthChart } from "./worth-chart";

export const metadata = { title: "Wealth" };

const HISTORY = 50;
type WealthParams = { removed?: string; history?: string; position?: string };
type Context = Awaited<ReturnType<typeof requireWorkspace>>;

export default async function WealthPage({ searchParams }: { searchParams?: Promise<WealthParams> } = {}) {
  let context: Context;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const params = (await searchParams) ?? {};
  return <Page><Suspense fallback={<><PageHeader path="/money/wealth" /><div role="status"><span className="sr-only">Loading…</span><SkeletonCard /></div></>}><Wealth context={context} params={params} /></Suspense></Page>;
}

async function Wealth({ context, params }: { context: Context; params: WealthParams }) {
  const { supabase, workspace } = context, { id, locale, timezone, display_currency: currency } = workspace, db = supabase as SupabaseClient;
  const today = calendarDate(new Date(), timezone), format = displayFormat(locale, timezone), { money, dateTime } = format;
  const itemsPromise = loadWealthItems(supabase, id, true), eventsPromise = loadWealthEvents(db, id), balancesPromise = loadBalanceEvidence(db, id, new Date().toISOString());
  const [items, accounts, assumptions, pending, events, scalable, evidence, imports, repayments, charted, people, personLines, openPaybacks, sharedAllocations, loanRepayments, personAccounts] = await Promise.all([
    itemsPromise,
    supabase.from("accounts").select("id, name, type, currency_code, archived_at").eq("workspace_id", id).order("name"),
    supabase.from("financial_assumptions").select("id, name, amount_minor::text, currency_code, starts_on").eq("workspace_id", id).eq("confirmed", true).eq("enabled", true).eq("cadence", "monthly").is("removed_at", null).order("name"),
    supabase.from("transactions").select("id, description, amount_minor::text, currency_code, posted_on").eq("workspace_id", id).eq("status", "pending").order("posted_on", { ascending: false }).limit(100),
    eventsPromise,
    supabase.from("scalable_connections").select("status, last_synced_at, portfolio, history_status").eq("workspace_id", id).in("status", ["active", "expired", "error"]).not("portfolio", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    loadNetWorthEvidence(db, workspace, { balances: balancesPromise, items: itemsPromise, events: eventsPromise }), loadImportStates(db, id), loadRepaymentLinks(db, id), chartedIsins(db, id),
    listSharedExpensePeople(supabase, id), listPersonLines(supabase, id), listSharedPaybackReviews(supabase, id, { openOnly: true }), listSharedPaybackAllocations(supabase, id), listLoanRepayments(supabase, id), listExpensePersonAccounts(supabase, id),
  ]);
  for (const result of [accounts, assumptions, pending]) if (result.error) throw result.error;
  const active = items.filter(item => !item.removed_at), names = new Map(active.map(item => [item.id, item.name]));
  const choices: FormChoices = { accounts: accounts.data ?? [], today, currency, locale,
    assumptions: (assumptions.data ?? []).map(item => ({ id: item.id, currency_code: item.currency_code, label: `${item.name} · ${money(item.amount_minor, item.currency_code)}` })),
    pending: (pending.data ?? []).map(item => ({ id: item.id, currency_code: item.currency_code, label: `${item.description} · ${money(item.amount_minor, item.currency_code)} · ${format.dayMonth(item.posted_on)}` })) };

  const worth = netWorthModel(evidence);
  const earliest = [...evidence.balances.ledger.map(row => row.posted_on), ...worth.valuations.map(row => row.as_of), ...evidence.scalable.rows.map(row => row.on_date), ...evidence.balances.snapshots.map(row => calendarDate(row.as_of, timezone))].reduce((min, date) => date < min ? date : min, today);
  const book = rateBook(await loadRates(supabase, id, currency, { from: earliest, to: today }), currency), total = convertedNetWorth(worth, book), split = worth.monthSplit(book);
  const portfolio = (scalable.data?.portfolio ?? null) as ScalablePortfolio | null, scalableIds = new Set(portfolio?.itemIds ?? []);
  const isins = new Map([...charted].map(isin => [scalableItemId(id, `isin:${isin}`), isin]));
  const positions = active.filter(item => scalableIds.has(item.id) && item.kind === "holding").sort((a, b) => Number(BigInt(b.amount_minor) - BigInt(a.amount_minor)));
  const portfolioHistory = portfolio ? scalablePortfolioHistory({ evidence, model: worth, portfolio, today, timeZone: timezone }) : { points: [], calculatedBefore: null };
  const findings = netWorthFindings({ accounts: worth.accounts, snapshots: evidence.balances.snapshots, ledger: evidence.balances.ledger, timeZone: timezone, locale, portfolio, imports, repayments,
    lastCalculated: worth.calculated.rows.at(-1) ?? null, firstReal: firstRealValue(worth.valuations, evidence.scalable.knownIds, worth.calculated.before, portfolio?.currency ?? "EUR"), movedOnBoundaryMinor: worth.movedOnBoundaryMinor });
  const loanIds = new Set(personLines.filter(isLoanLine).map(loan => loan.id)), groups = groupSharesByPerson(personLines);
  const waiting = new Set(openPaybacks.flatMap(review => review.personId ? [review.personId] : review.candidatePersonIds));
  const own = (kind: string) => active.filter(item => item.kind === kind && !scalableIds.has(item.id) && !loanIds.has(item.id));
  const days = worthHistory(worth.points(worthDates(earliest, today)), book, { loans: loanIds, things: new Set(items.filter(item => item.kind === "asset" && !evidence.scalable.knownIds.has(item.id) && !loanIds.has(item.id)).map(item => item.id)) });
  const holdings = own("holding"), assets = own("asset"), debts = own("debt"), cash = worth.accounts.filter(account => account.balance.amount_minor !== null).sort((a, b) => Number(BigInt(b.balance.amount_minor ?? 0) - BigInt(a.balance.amount_minor ?? 0)));
  const moves = split ? [{ label: "this month", minor: split.changeMinor }, ...([split.investmentsMinor, split.moneyMinor, split.ratesMinor].filter(minor => minor !== 0n).length > 1 ? [{ label: "in and out", minor: split.moneyMinor }, { label: "from investments", minor: split.investmentsMinor }] : []), ...(split.ratesMinor !== 0n ? [{ label: "from exchange rates", minor: split.ratesMinor }] : []), { label: "newly added", minor: split.newlyAddedMinor }].filter(move => move.minor !== 0n) : [];
  const open = params.position, position = open ? positions.find(item => item.id === open || isins.get(item.id) === open) ?? null : null;
  const list = (title: string, rows: typeof active) => rows.length > 0 && <Section title={title}><ul>{rows.map(item => <WealthItemRow key={item.id} item={item} choices={choices} book={book} />)}</ul></Section>;

  return <>
    <PageHeader path="/money/wealth" actions={<AddWealth forms={[...([["holding", "Investment"], ["asset", "Thing"], ["debt", "Debt"]] as const).map(([kind, label]) => ({ key: kind, label, form: <WealthForm kind={kind} {...choices} /> })),
      { key: "loan", label: "Loan to someone", form: <LoanForm people={people} today={today} currency={currency} locale={locale} /> }]} />} />
    <PageSections page="wealth" context={context} sections={{
      worth: days.length > 0 ? <><WorthChart days={days} currency={currency} locale={locale} moves={moves.map(move => ({ ...move, minor: move.minor.toString() }))} /><MissingRates currencies={currenciesWithoutRate(total.missingInputs)} to={currency} className="mt-3" /></>
        : <Empty action={<Link href="/money/accounts" className={quietAction}>Add an account<ChevronRight className="size-3.5" aria-hidden="true" /></Link>}>Nothing counted yet.</Empty>,
      problems: <NetWorthProblems findings={findings} unresolved={worth.unresolved} unbalanced={worth.accounts.length - cash.length} missing={describeMissingInputs(total.missingInputs.filter(input => input.startsWith("valuation:")), names)} locale={locale} />,
      investments: (portfolio || holdings.length > 0) && <Investments portfolio={portfolio} positions={positions.map(item => ({ item, href: `/money/wealth?position=${isins.get(item.id) ?? item.id}` }))} others={holdings} choices={choices} book={book} history={portfolioHistory.points} calculatedBefore={portfolioHistory.calculatedBefore}
          historyFailed={scalable.data?.history_status === "failed"} syncedAt={scalable.data?.last_synced_at ?? null} active={scalable.data?.status === "active"} locale={locale} timeZone={timezone} />,
      cash: cash.length > 0 && <Section title="Cash" action={<Link href="/money/accounts" className={quietAction}>Accounts<ChevronRight className="size-3.5" aria-hidden="true" /></Link>}><ul>{cash.map(account => <li key={account.id}><Link href={`/money/accounts?account=${account.id}`} className={listRow}><span className="min-w-0 flex-1 truncate font-medium">{account.name}</span><InBase minor={BigInt(account.balance.amount_minor ?? "0")} currency={account.currency_code} book={book} date={today} locale={locale} /></Link></li>)}</ul></Section>,
      people: groups.length > 0 && <People groups={groups} payments={[...sharedAllocations, ...loanRepayments]} waiting={waiting} people={people} accounts={personAccounts} today={today} locale={locale} />,
      things: list("Things you own", assets),
      debts: list("Debts", debts),
      edits: <History events={events} items={items} all={params.history === "all"} removed={params.removed === "1"} format={(minor, code) => formatMoney(minor, code, locale)} when={dateTime} />,
    }} />
    {open === "portfolio" && portfolio ? <PortfolioPanel total={money(portfolio.totalMinor, portfolio.currency)} view={valueHistoryView(portfolioHistory.points.map(point => ({ date: point.date, valueMinor: point.value, priceMinor: null, shares: null, trades: [], calculated: !!portfolioHistory.calculatedBefore && point.date < portfolioHistory.calculatedBefore })), portfolio.currency, format)} />
      : open && <PositionPanel key={open} isin={position ? isins.get(position.id) ?? null : null} item={position} />}
  </>;
}

function History({ events, items, all, removed, format, when }: { events: Awaited<ReturnType<typeof loadWealthEvents>>; items: { id: string; version: number }[]; all: boolean; removed: boolean; format: (minor: string, currency: string) => string; when: (value: string) => string }) {
  if (!events.length) return null;
  const versions = new Map(items.map(item => [item.id, item.version])), shown = all ? events : events.slice(0, HISTORY);
  return <details id="wealth-history" open={removed || all} className="scroll-mt-6 text-sm"><summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">History</summary>
    {removed && <p role="status" className="mt-3">Removed. Undo brings it back.</p>}
    <ul className="mt-2 divide-y divide-border">{shown.map(event => { const { before, after } = event, version = versions.get(event.item_id); return <li key={event.id} className="flex min-h-12 flex-wrap items-center justify-between gap-3 py-2">
      <p>{after.name} <span className="text-muted-foreground">· {[after.removed_at ? "Removed" : before ? `${format(before.amount_minor, before.currency_code)} → ${format(after.amount_minor, after.currency_code)}` : `Added ${format(after.amount_minor, after.currency_code)}`, when(event.created_at), event.undone_at && "Undone"].filter(Boolean).join(" · ")}</span></p>
      {!event.undone_at && version !== undefined && <SafeForm action={undoWealthEventSafely}><input type="hidden" name="eventId" value={event.id} /><input type="hidden" name="version" value={version} /><button aria-label={`Undo ${after.name} change`} className={quietAction}>Undo</button></SafeForm>}</li>; })}</ul>
    {shown.length < events.length && <Link href="/money/wealth?history=all#wealth-history" className={`${quietAction} -ml-2`}>All {events.length}</Link>}</details>;
}
