import { CoverageNote } from "@/components/coverage-note";
import { ScalableInvestments } from "@/components/scalable-investments";
import type { ScalablePortfolio } from "@/lib/scalable/portfolio";
import { SafeForm } from "@/components/safe-form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SkeletonCard } from "@/components/skeleton";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireWorkspace } from "@/lib/auth";
import { calendarDate } from "@/lib/finance/calendar";
import { carriedDebtPayments, currentOn, loadWealthItems, type WealthItem } from "@/lib/finance/wealth";
import { loadBalanceEvidence } from "@/lib/finance/balances";
import { describeOutdated, formatMoney as formatCurrency } from "@/lib/finance/format";
import { NetWorthChart } from "@/components/net-worth-chart";
import { WealthForm } from "./form";
import { removeWealthItemSafely, undoWealthEventSafely } from "./actions";
import { NetWorthProblems } from "./net-worth-problems";
import { loadImportStates, loadRepaymentLinks, netWorthFindings } from "@/lib/finance/net-worth-checks";
import { firstRealValue, loadWealthEvents, monthEnds, netWorth } from "@/lib/finance/net-worth";
import { describeMonthSplit, loadNetWorthEvidence, netWorthModel } from "@/lib/finance/net-worth-source";
import { chartedIsins } from "@/lib/scalable/charts";
import { scalableItemId } from "@/lib/scalable/portfolio";
import { scalablePortfolioHistory } from "@/lib/scalable/portfolio-history";
import { listSharedExpensePeople, listSharedExpenseShares, listSharedPaybackAllocations, listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { PaybackReview } from "../shared-expenses/payback-review";
import { dedupePaybackReviews, groupSharesByPerson, shareState, shareStatusText } from "../shared-expenses/share-view";
import { PositionDrawer } from "./position-drawer";

export const metadata = { title: "Wealth" };

const MONTHS = 12;
const HISTORY = 50;
const sections = [["holding", "Investments"], ["asset", "Assets"], ["debt", "Debts"]] as const;
type WealthParams = { removed?: string; history?: string; position?: string };

function sum(items: WealthItem[]) {
  const totals = new Map<string, bigint>();
  for (const item of items) if (!item.linked_account_id) totals.set(item.currency_code, (totals.get(item.currency_code) ?? 0n) + BigInt(item.amount_minor));
  return totals;
}

export default async function WealthPage({ searchParams }: { searchParams?: Promise<WealthParams> } = {}) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const params = (await searchParams) ?? {};
  return <main className="mx-auto w-full max-w-[1400px] space-y-8 px-4 py-6 sm:px-8 lg:py-8">
    <header className="flex flex-col gap-1"><p className="eyebrow">Investments · assets · debts</p><h1 className="page-title">Wealth</h1></header>
    <Suspense fallback={<div role="status"><span className="sr-only">Loading wealth…</span><SkeletonCard /></div>}>
      <WealthContent context={context} params={params} />
    </Suspense>
  </main>;
}

async function WealthContent({ context, params }: { context: Awaited<ReturnType<typeof requireWorkspace>>; params: WealthParams }) {
  const { supabase, workspace } = context;
  const db = supabase as SupabaseClient;
  const formatMoney = (amount: Parameters<typeof formatCurrency>[0], currency: string) => formatCurrency(amount, currency, workspace.locale);
  const today = calendarDate(new Date(), workspace.timezone);
  const itemsPromise = loadWealthItems(supabase, workspace.id, true), eventsPromise = loadWealthEvents(db, workspace.id), balancesPromise = loadBalanceEvidence(db, workspace.id, new Date().toISOString());
  const [items, accounts, assumptions, pending, events, scalable, netWorthEvidence, imports, repayments, charted, sharedPeople, sharedShares, openPaybacks, sharedAllocations] = await Promise.all([
    itemsPromise,
    supabase.from("accounts").select("id, name, type, currency_code, archived_at").eq("workspace_id", workspace.id).order("name"),
    supabase.from("financial_assumptions").select("id, name, amount_minor::text, currency_code, starts_on").eq("workspace_id", workspace.id).eq("confirmed", true).eq("enabled", true).eq("cadence", "monthly").is("removed_at", null).order("name"),
    supabase.from("transactions").select("id, description, amount_minor::text, currency_code, posted_on").eq("workspace_id", workspace.id).eq("status", "pending").order("posted_on", { ascending: false }).limit(100),
    eventsPromise,
    supabase.from("scalable_connections").select("status, last_synced_at, portfolio, history_status").eq("workspace_id", workspace.id).in("status", ["active", "expired", "error"])
      .not("portfolio", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    loadNetWorthEvidence(db, workspace, { balances: balancesPromise, items: itemsPromise, events: eventsPromise }),
    loadImportStates(db, workspace.id),
    loadRepaymentLinks(db, workspace.id),
    chartedIsins(db, workspace.id),
    listSharedExpensePeople(supabase, workspace.id),
    listSharedExpenseShares(supabase, workspace.id),
    listSharedPaybackReviews(supabase, workspace.id, { openOnly: true }),
    listSharedPaybackAllocations(supabase, workspace.id),
  ]);
  for (const result of [accounts, assumptions, pending]) if (result.error) throw result.error;
  const active = items.filter(item => !item.removed_at);
  const choices = { accounts: accounts.data ?? [], assumptions: (assumptions.data ?? []).map(item => ({ id: item.id, currency_code: item.currency_code, label: `${item.name} · ${formatMoney(item.amount_minor, item.currency_code)} · ${item.starts_on}` })),
    pending: (pending.data ?? []).map(item => ({ id: item.id, currency_code: item.currency_code, label: `${item.description} · ${formatMoney(item.amount_minor, item.currency_code)} · ${item.posted_on}` })), today, currency: workspace.display_currency, locale: workspace.locale };
  const itemById = new Map(items.map(item => [item.id, item]));

  const evidence = netWorthEvidence.balances, calculatedHistory = netWorthEvidence.scalable;
  const worth = netWorthModel(netWorthEvidence);
  const { calculated, valuations: allValuations, accounts: resolved, dated: valuations, now } = worth;
  const series = worth.points(monthEnds(today, MONTHS));
  const monthWords = describeMonthSplit(worth.monthSplit(workspace.display_currency), minor => formatMoney(minor, workspace.display_currency));
  const unbalanced = resolved.filter(account => account.balance.amount_minor === null).length;
  const totals = netWorth(now);
  const currencies = [...totals.keys()].sort((a, b) => Number(b === workspace.display_currency) - Number(a === workspace.display_currency) || a.localeCompare(b));
  const chartPoints = (currency: string) => series.flatMap(point => { const value = netWorth(point).get(currency); return value === undefined || !point.known ? [] : [{ date: point.date, value, uncertain: point.uncertain.join(". ") || undefined }]; });
  const history = params.history === "all" ? events : events.slice(0, HISTORY);
  const portfolio = (scalable.data?.portfolio ?? null) as ScalablePortfolio | null;
  const scalableIds = new Set(portfolio?.itemIds ?? []);
  const positionLinks = Object.fromEntries([...charted].map(isin => [scalableItemId(workspace.id, `isin:${isin}`), isin]));
  const openIsin = params.position && positionLinks[scalableItemId(workspace.id, `isin:${params.position}`)] ? params.position : null;
  const findings = netWorthFindings({ accounts: resolved, snapshots: evidence.snapshots, ledger: evidence.ledger, timeZone: workspace.timezone, locale: workspace.locale, portfolio, imports, repayments,
    lastCalculated: calculated.rows.at(-1) ?? null, firstReal: firstRealValue(allValuations, calculatedHistory.knownIds, calculated.before, portfolio?.currency ?? "EUR"), movedOnBoundaryMinor: worth.movedOnBoundaryMinor });
  const scalableHistory = portfolio ? scalablePortfolioHistory({ evidence: netWorthEvidence, model: worth, portfolio, today, timeZone: workspace.timezone }) : { points: [], calculatedBefore: null };
  const lentGroups = groupSharesByPerson(sharedShares);
  const lentPersonIds = new Set(lentGroups.map(group => group.personId));
  const paybackQuestions = dedupePaybackReviews(openPaybacks).filter(review =>
    (review.personId !== null && lentPersonIds.has(review.personId)) || review.candidatePersonIds.some(id => lentPersonIds.has(id)));
  const transactionHref = (transactionId: string) => `/money/transactions?transaction=${transactionId}`;

  return <>
    <section aria-label="Net worth" className="space-y-4">
      {currencies.map(currency => { const recorded = chartPoints(currency); const values = recorded.map(point => point.value); const low = values.reduce((a, b) => b < a ? b : a, values[0]), high = values.reduce((a, b) => b > a ? b : a, values[0]); return <div key={currency} className="rounded-xl border border-border bg-card p-6">
        <h2 className="text-sm text-muted-foreground">Net worth ({currency})</h2>
        <p className="mt-1 break-words font-mono text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">{formatMoney(totals.get(currency) ?? 0n, currency)}</p>
        {currency === workspace.display_currency && monthWords && <p className="mt-1 font-mono text-xs text-muted-foreground">This month: {monthWords}</p>}
        <div className="mt-1"><CoverageNote counted={resolved.length - unbalanced} total={resolved.length} /></div>
        <dl className="mt-5 grid gap-4 sm:grid-cols-3 border-t border-border pt-4 text-sm">
          {([["Accounts", now.accounts], ["Investments & assets", now.assets], ["Debts", now.debts]] as const).map(([label, map]) => <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words font-mono tabular-nums">{formatMoney(map.get(currency) ?? 0n, currency)}</dd></div>)}
        </dl>
        <div className="mt-5"><NetWorthChart label={`Recorded net worth in ${currency} at each month end`}
          points={recorded.map(point => ({ date: point.date, label: point.date === today ? "Today" : point.date, amount: formatMoney(point.value, currency), y: Number(point.value), uncertain: point.uncertain }))} /></div>
        <p className="mt-1 flex justify-between text-xs text-muted-foreground"><span>{recorded[0].date}</span><span>Today</span></p>
        <p className="mt-1 text-xs text-muted-foreground">Lowest {formatMoney(low, currency)} · highest {formatMoney(high, currency)}</p>
        <details className="mt-2"><summary className="min-h-11 cursor-pointer content-center text-sm underline">Net worth by month</summary>
          <table className="mt-2 w-full text-sm"><caption className="sr-only">Recorded net worth in {currency} at each month end</caption><thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th scope="col" className="py-1.5 font-medium">Date</th><th scope="col" className="py-1.5 text-right font-medium">Net worth</th></tr></thead>
            <tbody>{series.map(point => { const value = netWorth(point).get(currency); return <tr key={point.date} className="border-b border-border last:border-0"><th scope="row" className="py-1.5 text-left font-normal">{point.date === today ? "Today" : point.date}</th><td className="py-1.5 text-right font-mono tabular-nums">{value === undefined || !point.known ? "Nothing recorded" : formatMoney(value, currency)}{point.uncertain.length > 0 && <span className="block font-sans text-xs text-warning">Not proven: {point.uncertain.join(". ")}</span>}</td></tr>; })}</tbody></table>
        </details>
      </div>; })}
      {valuations.outdated.length > 0 && <p className="text-xs text-muted-foreground">{describeOutdated(valuations.outdated)}</p>}
      {unbalanced > 0 && <p className="text-sm">{unbalanced} account{unbalanced === 1 ? " has" : "s have"} no usable balance and {unbalanced === 1 ? "is" : "are"} left out. <Link href="/money/accounts" className="font-medium text-brand underline">Review account balances</Link></p>}
      {!currencies.length && !active.length && <div className="rounded-xl border border-border bg-card p-6 text-sm"><p className="font-medium">Add your first item</p><p className="mt-1 text-muted-foreground">Net worth is your accounts plus investments and assets, minus debts. Start with one below.</p></div>}
      {!currencies.length && active.length > 0 && <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">No recorded balances or valuations count today yet.</p>}
      {openPaybacks.some(review => BigInt(review.amountMinor) > 0n) && <p className="text-sm text-muted-foreground">Net worth includes the booked payments and the amounts people still owe. <Link href="/ai/activity?filter=attention" className="underline">Review the possible paybacks</Link> to link the two.</p>}
      <NetWorthProblems findings={findings} unresolved={worth.unresolved} locale={workspace.locale} />
    </section>

    {portfolio && <ScalableInvestments portfolio={portfolio} positions={active.filter(item => scalableIds.has(item.id) && item.kind === "holding").sort((a, b) => Number(BigInt(b.amount_minor) - BigInt(a.amount_minor)))}
      history={scalableHistory.points} calculatedBefore={scalableHistory.calculatedBefore}
      historyFailed={scalable.data?.history_status === "failed"} syncedAt={scalable.data?.last_synced_at ?? null} active={scalable.data?.status === "active"} locale={workspace.locale} timeZone={workspace.timezone} positionLinks={positionLinks} />}

    {lentGroups.length > 0 && <section id="lent-to-people" aria-label="Lent to people" className="scroll-mt-24 space-y-3">
      <div><h2 className="text-sm font-medium">Lent to people</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">Purchases you split with people, per person and currency. Open amounts are still owed to you; paid shares stay here as history.</p></div>
      {lentGroups.map(group => <article key={`${group.personId}|${group.currencyCode}`} className="space-y-2 rounded-xl border border-border bg-card px-5 py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-medium">{group.personName}</h3>
          <p className="font-mono text-sm tabular-nums">{group.openMinor > 0n ? `${group.personName} owes you ${formatMoney(group.openMinor, group.currencyCode)}` : group.openMinor < 0n ? `You owe ${group.personName} ${formatMoney(-group.openMinor, group.currencyCode)}` : "All settled"}</p></div>
        <ul className="divide-y divide-border text-sm">{[...group.shares].sort((a, b) => b.postedOn.localeCompare(a.postedOn) || b.id.localeCompare(a.id)).map(share => {
          const state = shareState(share);
          const payments = sharedAllocations.filter(allocation => allocation.shareId === share.id);
          return <li key={share.id} className="py-2">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"><Link href={transactionHref(share.transactionId)} className="underline">{share.postedOn} · {share.description}</Link><span className="font-mono tabular-nums">{formatMoney(state.originalMinor, share.currencyCode)}</span></p>
            <p className="text-xs text-muted-foreground">{shareStatusText(share, workspace.locale)}</p>
            {state.openMinor !== 0n && <Link className="text-xs text-brand underline" prefetch={false} href={`/money/transactions?status=posted&kind=ordinary&direction=${state.openMinor > 0n ? "income" : "outflow"}&paybackShare=${share.id}`}>{state.openMinor > 0n ? "Find a payback" : "Find money you returned"}</Link>}
            {payments.length > 0 && <ul className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">{payments.map(allocation => <li key={allocation.id}>Paid back by <Link href={transactionHref(allocation.paymentId)} className="underline">{allocation.description} · {allocation.postedOn} · {formatMoney(allocation.amountMinor, allocation.currencyCode)}</Link></li>)}</ul>}
          </li>;
        })}</ul>
      </article>)}
      {paybackQuestions.map(review => <div key={`${review.paymentId}:${review.paymentVersion}`} className="rounded-xl border border-border bg-card px-5 py-4">
        <PaybackReview review={review} people={sharedPeople} shares={sharedShares} allocations={sharedAllocations.filter(allocation => allocation.paymentId === review.paymentId)} locale={workspace.locale} />
      </div>)}
    </section>}

    <section aria-label="Add wealth" className="flex flex-wrap gap-2">{sections.map(([kind, title]) => <details key={kind} className="group rounded-lg border border-border bg-card open:basis-full open:p-5"><summary className="cursor-pointer px-3 py-1.5 text-sm font-medium group-open:p-0">Add {kind === "holding" ? "investment" : kind}<span className="sr-only"> ({title})</span></summary><WealthForm kind={kind} {...choices} /></details>)}</section>

    {sections.map(([kind, title]) => {
      const rows = active.filter(item => item.kind === kind && !scalableIds.has(item.id));
      if (!rows.length) return null;
      return <section key={kind} aria-label={title} className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-sm font-medium">{title} <span className="font-normal text-muted-foreground">{rows.length}</span></h2>
          <p className="font-mono text-sm text-muted-foreground tabular-nums">{[...sum(rows.filter(item => item.as_of <= today))].map(([currency, amount]) => formatMoney(amount, currency)).join(" · ")}</p></div>
        <div className="divide-y divide-border rounded-xl border border-border bg-card">{rows.map(item => {
          const payments = (() => { try { return item.kind === "debt" && item.next_payment_on && BigInt(item.monthly_payment_minor ?? "0") > 0n ? carriedDebtPayments({ principalMinor: BigInt(item.amount_minor), annualRate: item.annual_rate_text!, monthlyPaymentMinor: BigInt(item.monthly_payment_minor!), nextPaymentOn: item.next_payment_on, asOf: item.as_of }, today, 365) : []; } catch { return null; } })();
          return <article key={item.id} id={`item-${item.id}`} className="scroll-mt-24 space-y-2 px-5 py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-medium">{item.name}</h3>
              <p className="font-mono font-semibold tabular-nums">{formatMoney(item.amount_minor, item.currency_code)}</p></div>
            <p className="text-xs text-muted-foreground">As of {item.as_of}{item.kind === "holding" ? ` · ${item.quantity_text} × ${item.currency_code} ${item.unit_price_text}` : ""}{item.kind === "debt" ? ` · ${item.annual_rate_text}% a year · ${formatMoney(item.monthly_payment_minor ?? "0", item.currency_code)}/month` : ""}{item.linked_account_id ? " · Inside an account balance" : item.as_of > today ? " · Dated in the future, not in net worth" : currentOn(item, today) ? "" : " · Not from today, last known value"}</p>
            {item.cost_basis_minor !== null && (() => { const gain = BigInt(item.amount_minor) - BigInt(item.cost_basis_minor); const cost = BigInt(item.cost_basis_minor);
              return <p className={`text-xs ${gain > 0n ? "text-success" : gain < 0n ? "text-danger" : "text-muted-foreground"}`}>{gain > 0n ? "+" : ""}{formatMoney(gain, item.currency_code)}{cost > 0n ? ` (${gain > 0n ? "+" : ""}${(Number(gain * 10000n / cost) / 100).toFixed(1)}%)` : ""} since bought for {formatMoney(cost, item.currency_code)}</p>; })()}
            {item.kind === "debt" && (payments === null ? <p className="text-xs text-warning">Update the next repayment date and principal to project payments.</p> : payments.length > 0 && <ul className="space-y-0.5 text-xs text-muted-foreground">{payments.slice(0, 3).map(payment => <li key={payment.date}>{payment.date}: {formatMoney(payment.paymentMinor, item.currency_code)} payment, {formatMoney(payment.interestMinor, item.currency_code)} assumed interest, {formatMoney(payment.remainingMinor, item.currency_code)} left</li>)}</ul>)}
            <div className="flex flex-wrap items-start gap-4">
              <details className="min-w-0 flex-1"><summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">Edit valuation and details</summary><WealthForm kind={item.kind} item={item} {...choices} /></details>
              <SafeForm action={removeWealthItemSafely}><input type="hidden" name="id" value={item.id} /><input type="hidden" name="version" value={item.version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} /><button aria-label={`Remove ${item.name} (keep history)`} className="min-h-11 text-sm text-muted-foreground hover:text-foreground">Remove</button></SafeForm>
            </div>
          </article>;
        })}</div>
      </section>;
    })}
    {params.removed === "1" && <p role="status" className="text-sm">Removed from your net worth. Its history is kept, and Undo below brings it back.</p>}
    <details id="wealth-history" open={params.removed === "1" || params.history === "all"} className="scroll-mt-24 rounded-xl border border-border bg-card px-5 py-4"><summary className="cursor-pointer text-sm font-medium">Wealth source history and undo</summary><ul className="mt-3 divide-y divide-border">{history.map(event => {
      const { after, before } = event; const current = itemById.get(event.item_id);
      return <li key={event.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"><span><span className="font-medium">{after.name}</span> <span className="font-mono tabular-nums">{before ? formatMoney(before.amount_minor, before.currency_code) : "New"} → {formatMoney(after.amount_minor, after.currency_code)}</span>{after.removed_at ? " · Removed" : ""}
        <span className="block text-xs text-muted-foreground">Valued {after.as_of} · saved {new Date(event.created_at).toLocaleString(workspace.locale, { timeZone: workspace.timezone })}{event.undone_at ? " · Undone" : ""}</span></span>
        {!event.undone_at && current && <SafeForm action={undoWealthEventSafely}><input type="hidden" name="eventId" value={event.id} /><input type="hidden" name="version" value={current.version} /><button aria-label={`Undo ${after.name} change`} className="min-h-11 text-sm text-muted-foreground hover:text-foreground">Undo</button></SafeForm>}</li>;
    })}</ul>{history.length < events.length && <a href="/money/wealth?history=all#wealth-history" className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-brand underline">Show all {events.length} changes</a>}{!events.length && <p className="mt-2 text-sm text-muted-foreground">Every add, edit and removal appears here with undo.</p>}</details>
    {params.position ? <PositionDrawer key={params.position} isin={params.position} item={openIsin ? items.find(item => item.id === scalableItemId(workspace.id, `isin:${openIsin}`) && !item.removed_at) ?? null : null} /> : null}
  </>;
}
