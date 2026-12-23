import { ChevronLeft, ChevronRight, Plus, Target } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { SourceCoverageDetails } from "@/app/source-coverage";
import { CurrencySelect } from "@/components/currency-select";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { MonthBars } from "@/components/month-bars";
import { PaceChart } from "@/components/pace-chart";
import { PageSections } from "@/components/customize/page-sections";
import { SafeForm } from "@/components/safe-form";
import { Skeleton } from "@/components/skeleton";
import { CategoryTile, hue } from "@/components/ui/category";
import { Drawer } from "@/components/ui/drawer";
import { iconButton } from "@/components/ui/inspector";
import { Empty, listRow, Page, PageHeader, quietAction, Section } from "@/components/ui/page";
import { allPages } from "@/lib/all-pages";
import { requireWorkspace } from "@/lib/auth";
import { calendarDate } from "@/lib/finance/calendar";
import { formatInputAmount, formatMoney } from "@/lib/finance/format";
import { loadMonthSpending, monthStart } from "@/lib/finance/month-spending";
import { buildSourceCoverage, loadSourceCoverageMetadata } from "@/lib/finance/source-coverage";
import { rateBook } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { MissingRates } from "../currency/missing-rates";
import { budgetProgress, inPlanCurrency, monthPrefix, nextMonthStart, type MonthlyLimit, type SpendingPlanTransaction } from "@/lib/finance/spending-plans";
import { optionsOf } from "@/lib/customize/layout";
import { loadCustomization } from "@/lib/customize/store";
import { cn } from "@/lib/utils";
import { PlanningHistory } from "../history";
import { percentOf } from "../ui";
import { saveSpendingPlanSafely, setRolloverSafely, toggleSpendingPlanSafely } from "./actions";
import { absMinor } from "@/lib/finance/minor";

export const metadata = { title: "Spending" };

type Db = Awaited<ReturnType<typeof requireWorkspace>>["supabase"];

async function loadLimitHistory(supabase: Db, workspaceId: string, from: string) {
  const rows: (MonthlyLimit & { plan_id: string })[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = await supabase.from("spending_plan_limits").select("plan_id, limit_minor::text, enabled, version, effective_month").eq("workspace_id", workspaceId).lte("effective_month", from).order("effective_month").order("id").range(offset, offset + 499);
    if (page.error) throw page.error;
    rows.push(...page.data);
    if (page.data.length < 500) return rows;
  }
}

async function loadSpending(supabase: Db, workspaceId: string, from: string, before: string) {
  type Row = { account_id: string; amount_minor: string; currency_code: string; status: string; kind: string; category_id: string | null; posted_on: string; refund_of_id: string | null; review_reasons: string[] };
  const coverageRows = await allPages<Row>((start, end, count) => supabase.from("effective_transactions")
    .select("account_id, amount_minor::text, currency_code, status, kind, category_id, posted_on, refund_of_id, review_reasons", count ? { count } : undefined)
    .eq("workspace_id", workspaceId).gte("posted_on", from).lt("posted_on", before).order("id").range(start, end), 1000);
  const rows: (SpendingPlanTransaction & { refundOfId: string | null })[] = coverageRows.map(item => ({ amountMinor: BigInt(item.amount_minor), currencyCode: item.currency_code, status: item.status, kind: item.kind, reviewReasons: item.review_reasons,
    categoryId: item.category_id, postedOn: String(item.posted_on).slice(0, 10), refundOfId: item.refund_of_id ?? null }));
  const refundIds = [...new Set(rows.flatMap(row => row.kind === "refund" && row.refundOfId ? [row.refundOfId] : []))];
  const batches = await Promise.all(Array.from({ length: Math.ceil(refundIds.length / 100) }, (_, index) =>
    supabase.from("transactions").select("id, category_id, currency_code").eq("workspace_id", workspaceId).in("id", refundIds.slice(index * 100, index * 100 + 100))));
  const originals = new Map<string, { category_id: string | null; currency_code: string }>();
  for (const { data, error } of batches) { if (error) throw error; for (const item of data ?? []) originals.set(item.id, item); }
  const sharedOriginals = new Set<string>();
  for (let index = 0; index < refundIds.length; index += 100) {
    const { data, error } = await supabase.from("transaction_splits").select("parent_transaction_id").eq("workspace_id", workspaceId)
      .not("person_id", "is", null).in("parent_transaction_id", refundIds.slice(index, index + 100));
    if (error) throw error;
    for (const item of data ?? []) sharedOriginals.add(item.parent_transaction_id);
  }
  for (const row of rows) if (row.kind === "refund" && row.refundOfId) {
    const original = originals.get(row.refundOfId);
    if (sharedOriginals.has(row.refundOfId) && row.categoryId) {
      row.refundOfCurrencyCode = original?.currency_code ?? null;
      continue;
    }
    row.refundOfCategoryId = original?.category_id ?? null;
    row.refundOfCurrencyCode = original?.currency_code ?? null;
  }
  return { rows, coverageRows };
}

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
type Named = { id: string; name: string };
const monthHref = (month: string) => `/plan/spending?month=${month}`;

export default async function SpendingPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  let context: Context;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { workspace } = context;
  const thisMonth = monthPrefix(new Date(), workspace.timezone);
  const requested = z.string().regex(/^(20\d\d|2100)-(0[1-9]|1[0-2])$/).safeParse((await searchParams).month);
  const month = requested.success ? requested.data : thisMonth;
  const name = new Date(`${month}-01T00:00:00Z`).toLocaleDateString(workspace.locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const step = (offset: number, label: string, icon: React.ReactNode) => <Link href={monthHref(monthStart(month, offset).slice(0, 7))} scroll={false} aria-label={label} className={iconButton}>{icon}</Link>;
  return <Page>
    <PageHeader path="/plan/spending" actions={<nav aria-label="Month" className="flex items-center text-sm">{step(-1, "Previous month", <ChevronLeft className="size-4.5" aria-hidden="true" />)}
      <span className="min-w-32 text-center font-medium">{name}</span>{step(1, "Next month", <ChevronRight className="size-4.5" aria-hidden="true" />)}</nav>} />
    <Suspense key={month} fallback={<div role="status"><span className="sr-only">Loading…</span><Skeleton className="h-20" /><Skeleton className="mt-10 h-52" /><div className="mt-12 grid gap-14 lg:grid-cols-2"><Skeleton className="h-96" /><Skeleton className="h-96" /></div></div>}>
      <Month context={context} month={month} thisMonth={thisMonth} name={name} /></Suspense>
  </Page>;
}

async function loadLimits({ supabase, workspace }: Context, month: string, thisMonth: string) {
  const from = `${month}-01`, next = nextMonthStart(month);
  const { data, error } = await supabase.from("spending_plans").select("id, category_id, currency_code, limit_minor::text, enabled, version, rollover, rollover_from")
    .eq("workspace_id", workspace.id).order("created_at", { ascending: false });
  if (error) throw error;
  if (!data.length) return [];
  const earliest = data.filter(plan => plan.rollover).map(plan => plan.rollover_from.slice(0, 7)).sort()[0];
  const rowsFrom = earliest && earliest < month ? `${earliest}-01` : from;
  const [{ rows, coverageRows }, limitHistory, sources, rates] = await Promise.all([loadSpending(supabase, workspace.id, rowsFrom, next), loadLimitHistory(supabase, workspace.id, from), loadSourceCoverageMetadata(supabase, workspace.id, true), loadRates(supabase, workspace.id, workspace.display_currency, { from: rowsFrom, to: next })]);
  const to = new Date(Date.parse(`${next}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return data.map(plan => {
    const history = limitHistory.filter(item => item.plan_id === plan.id).sort((a, b) => a.effective_month.localeCompare(b.effective_month) || a.version - b.version), known = history.at(-1);
    const limit = month === thisMonth ? BigInt(plan.limit_minor) : known ? BigInt(known.limit_minor) : null;
    const coverage = buildSourceCoverage({ from: plan.rollover ? plan.rollover_from : from, to, currencyCode: plan.currency_code }, coverageRows, sources?.imports, sources?.sources);
    const result = budgetProgress(inPlanCurrency(rows, rateBook(rates, plan.currency_code)), plan.category_id, plan.currency_code, month, limit, plan.rollover ? { startsMonth: plan.rollover_from.slice(0, 7), history } : undefined, coverage);
    return { ...plan, coverage, result, limit, active: (month === thisMonth ? plan.enabled : known?.enabled) ?? false, cap: result.allowanceMinor ?? limit };
  });
}
type Limit = Awaited<ReturnType<typeof loadLimits>>[number];

async function Month({ context, month, thisMonth, name }: { context: Context; month: string; thisMonth: string; name: string }) {
  const { supabase, workspace } = context, { locale, display_currency: currency } = workspace;
  const today = calendarDate(new Date(), workspace.timezone);
  const [data, limits, categoryRows, merchantRows] = await Promise.all([loadMonthSpending(supabase, workspace.id, currency, month, today), loadLimits(context, month, thisMonth),
    supabase.from("categories").select("id, name").eq("workspace_id", workspace.id).order("name"), supabase.from("merchants").select("id, name").eq("workspace_id", workspace.id)]);
  if (categoryRows.error) throw categoryRows.error;
  if (merchantRows.error) throw merchantRows.error;
  const categories: Named[] = categoryRows.data, names = new Map(categories.map(row => [row.id, row.name])), merchants = new Map(merchantRows.data.map(row => [row.id, row.name]));
  const money = (minor: bigint, code = currency) => formatMoney(minor, code, locale);
  const label = (key: string, style: "short" | "long") => new Date(`${key}-01T00:00:00Z`).toLocaleDateString(locale, { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" });
  const difference = data.total.spendingMinor - data.beforeSoFarMinor;
  const compared = data.beforeSoFarMinor > 0n && difference !== 0n ? `${money(absMinor(difference))} ${difference < 0n ? "less" : "more"} than ${month === thisMonth ? "this time last month" : label(data.previous, "long")}` : undefined;
  const largest = data.categories[0]?.minor ?? 0n;
  const merchantRowsShown = optionsOf((await loadCustomization()).document, "spending", "merchants").number("rows");
  const limited = new Set(limits.map(limit => limit.category_id));
  const rows = [...limits.map(limit => ({ key: limit.id, id: limit.category_id, minor: limit.result.spentMinor, limit })), ...data.categories.filter(category => !category.id || !limited.has(category.id)).map(category => ({ key: category.id ?? "none", id: category.id, minor: category.minor, limit: undefined }))]
    .sort((a, b) => a.minor < b.minor ? 1 : a.minor > b.minor ? -1 : 0);
  const ledger = (params: Record<string, string>) => `/money/transactions?${new URLSearchParams({ from: data.from, to: data.to, ...params })}`;
  const list = (items: typeof data.merchants, direction: "income" | "outflow") => <ul>{[...items.filter(item => item.id), ...items.filter(item => !item.id)].slice(0, direction === "outflow" ? merchantRowsShown : 8).map(item => <li key={item.id ?? "none"}><Link href={ledger({ merchant: item.id ?? "none", direction })} className={listRow}>
    <span className="min-w-0 flex-1 truncate font-medium">{item.id ? merchants.get(item.id) ?? "Unknown" : "Everyone else"}</span>{item.count > 1 && <span className="text-[13px] text-muted-foreground">{item.count}×</span>}<span className={cn("w-24 text-right", direction === "income" && "text-success")}>{money(item.minor)}</span></Link></li>)}</ul>;

  return <PageSections page="spending" context={context} sections={{
    months: <><MonthBars currency={currency} locale={locale} note={compared} totals={{ in: data.total.incomeMinor.toString(), out: data.total.spendingMinor.toString(), name }} months={data.months.map(item => ({ key: item.month, label: label(item.month, "short"), name: label(item.month, "long"),
      inMinor: item.incomeMinor.toString(), outMinor: item.spendingMinor.toString(), href: monthHref(item.month), selected: item.month === month }))} />
    {data.total.partial && !data.total.missing.length && <p role="status" className="mt-3 text-[13px] text-warning">Some payments still need checking. <Link href="/inbox" className="underline">Inbox</Link></p>}
    <MissingRates currencies={data.total.missing} to={currency} className="mt-3" /></>,
    pace: <PaceChart now={data.pace} before={data.before} nowName={label(month, "short")} beforeName={label(data.previous, "short")} currency={currency} locale={locale} />,
    categories: <Section title="Categories" action={categories.length > 0 && <Drawer trigger={<><Plus className="size-3.5" aria-hidden="true" />Limit</>} triggerLabel="Add a limit" triggerClassName={quietAction} title="Monthly limit"><NewLimit categories={categories} currency={currency} locale={locale} /></Drawer>}>
        {rows.length ? <ul>{rows.map(({ key, id, minor, limit }) => {
          const category = id ? names.get(id) : null, title = category ?? "Uncategorized", code = limit?.currency_code ?? currency;
          const cap = limit?.active ? limit.cap : null, left = cap !== null ? cap - minor : null, sure = limit?.result.remainingMinor !== null, over = cap !== null && minor > cap;
          const width = cap !== null ? percentOf(minor, cap) : Math.max(minor > 0n ? 2 : 0, percentOf(minor, largest));
          return <li key={key} className="group/category relative"><Link href={ledger({ category: id ?? "none" })} className={`${listRow} min-h-14 pr-10`}>
            <CategoryTile name={category} />
            <span className="min-w-0 flex-1"><span className="flex items-baseline justify-between gap-3"><span className="truncate font-medium">{title}</span>
              <span className="shrink-0"><span className="font-medium">{money(minor, code)}</span>{cap !== null && <span className="text-muted-foreground"> / {money(cap, code)}</span>}</span></span>
              <span className="mt-1.5 flex items-center gap-3"><span className="block h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted" {...(cap !== null ? { role: "progressbar", "aria-label": `${title} limit used`, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": width } : {})}>
                <span className={cn("block h-full rounded-full", over ? "bg-danger" : category ? "hue-fill" : "bg-subtle", cap === null && "opacity-55")} style={{ ...hue(category), width: `${width}%` }} /></span>
                {left !== null && <span title={limit?.result.limitation ?? undefined} className={cn("shrink-0 text-[12.5px]", over ? "font-medium text-danger" : "text-muted-foreground")}>{sure ? "" : "≈ "}{left < 0n ? `${money(-left, code)} over` : `${money(left, code)} left`}</span>}</span></span>
          </Link>
          {id && <span className={cn("absolute right-0 top-3 transition-opacity", !limit && "opacity-0 focus-within:opacity-100 group-hover/category:opacity-100 max-lg:opacity-100")}><Drawer trigger={<Target className="size-4" aria-hidden="true" />} triggerLabel={`${title} limit`} triggerClassName={iconButton} title={title}>
            {limit ? <EditLimit limit={limit} name={title} locale={locale} /> : <NewLimit categories={[{ id, name: title }]} currency={currency} locale={locale} />}</Drawer></span>}
          </li>;
        })}</ul> : <Empty>Nothing spent in {name}.</Empty>}
      </Section>,
    merchants: data.merchants.length > 0 && <Section title="Where it went">{list(data.merchants, "outflow")}</Section>,
    sources: data.sources.length > 0 && <Section title="Where it came from">{list(data.sources, "income")}</Section>,
    edits: <Suspense fallback={null}><PlanningHistory entityType="spending_plan" destination="/plan/spending" categories={names} /></Suspense>,
  }} />;
}

function NewLimit({ categories, currency, locale }: { categories: Named[]; currency: string; locale: string }) {
  const [only] = categories;
  return <SafeForm action={saveSpendingPlanSafely} className="grid gap-4">
    {categories.length === 1 && only ? <input type="hidden" name="categoryId" value={only.id} /> : <label className={fieldLabel}>Category<select name="categoryId" className={control}>{categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    <div className="grid grid-cols-[1fr_9rem] gap-3"><label className={fieldLabel}>Per month<input name="amount" required autoFocus inputMode="decimal" placeholder="400" aria-label="Monthly limit" className={control} /></label>
      <label className={fieldLabel}>Currency<CurrencySelect name="currency" label="Currency" defaultValue={currency} locale={locale} /></label></div>
    <button className={primaryButton}>Set limit</button>
  </SafeForm>;
}

function EditLimit({ limit, name, locale }: { limit: Limit; name: string; locale: string }) {
  const identity = () => <><input type="hidden" name="planId" value={limit.id} /><input type="hidden" name="version" value={limit.version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} /></>;
  const money = (minor: bigint) => formatMoney(minor, limit.currency_code, locale), { rolloverResult, limitation } = limit.result;
  return <div className="space-y-7">
    <SafeForm action={saveSpendingPlanSafely} className="grid grid-cols-[1fr_auto] items-end gap-3">{identity()}
      <label className={fieldLabel}>Per month ({limit.currency_code})<input name="amount" required inputMode="decimal" defaultValue={formatInputAmount(limit.limit_minor, limit.currency_code)} className={control} /></label>
      <button aria-label={`Update ${name} limit`} className={primaryButton}>Save</button></SafeForm>
    <SafeForm action={setRolloverSafely} className="grid grid-cols-[1fr_auto] items-end gap-3">{identity()}
      <label className="col-span-2 flex items-center gap-2.5 text-sm"><input type="checkbox" name="rollover" defaultChecked={limit.rollover} className="size-4 accent-foreground" />Carry what is left into the next month</label>
      <label className={fieldLabel}>Starting<input type="month" name="rolloverFrom" required defaultValue={limit.rollover_from.slice(0, 7)} className={control} /></label><button className={outlineButton}>Save</button>
      {rolloverResult?.status === "available" && <p className="col-span-2 text-[13px] text-muted-foreground">{money(rolloverResult.carriedMinor)} carried over</p>}</SafeForm>
    {limitation && <p className="text-[13px] text-warning">{limitation}. <Link href="/inbox" className="underline">Check the inbox</Link></p>}
    <SourceCoverageDetails coverage={limit.coverage} locale={locale} />
    <SafeForm action={toggleSpendingPlanSafely}>{identity()}<input type="hidden" name="enabled" value={limit.enabled ? "false" : "true"} /><button className={`${ghostButton} -ml-3`}>{limit.enabled ? "Pause limit" : "Resume limit"}</button></SafeForm>
  </div>;
}
