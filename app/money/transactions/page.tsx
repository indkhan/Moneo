import { Bookmark, Check, ListFilter, Plus, X } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { PageSections } from "@/components/customize/page-sections";
import { DetailsMenu } from "@/components/details-menu";
import { primaryButton } from "@/components/form-styles";
import { Drawer } from "@/components/ui/drawer";
import { inspectorPanel } from "@/components/ui/inspector";
import { Empty, Page, PageHeader } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { optionsOf } from "@/lib/customize/layout";
import { loadCustomization } from "@/lib/customize/store";
import { calendarDate } from "@/lib/finance/calendar";
import { formatMoney } from "@/lib/finance/format";
import { rateBook } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { sharedWith } from "@/lib/finance/shared-expenses";
import { SavedViewsPanel } from "../views/panel";
import { invalidStoredViewScope, parseStoredFilters, parseViewId, savedViewToParams } from "../views/validate";
import { TransactionDrawer } from "./drawer";
import { EditingHistory, RestoreManualEntry } from "./editing-history";
import { barButton, FilterBar } from "./filter-bar";
import { DEFAULT_SORT, SORT_ORDER, parseTransactionParams, toQueryParams, type ParsedTransactionParams, type TransactionGroup, type TransactionSort } from "./filters";
import { LedgerFlow } from "./flow";
import { addConverted, groupKey, orderByGroup, summarizeGroups } from "./grouping";
import { kindLabel, statusLabel } from "./labels";
import { LedgerTable, type LedgerHeading, type LedgerRow } from "./ledger-table";
import { ManualTransactionForm } from "./manual-form";
import { LedgerPagination } from "./pagination";
import { ledgerTable, scopeLedger } from "./scope";

export const metadata = { title: "Transactions" };

const PAGE_SIZE = 50;
const GROUP_SCAN_LIMIT = 1000;
const GROUPS: { value: TransactionGroup | ""; label: string }[] = [{ value: "", label: "Day" }, { value: "month", label: "Month" }, { value: "category", label: "Category" }, { value: "merchant", label: "Merchant" }];
const SORTS: { value: TransactionSort; label: string }[] = [{ value: "date-desc", label: "Newest" }, { value: "date-asc", label: "Oldest" }, { value: "amount-desc", label: "Most in" }, { value: "amount-asc", label: "Most out" }];
const menuItem = "flex h-9 items-center justify-between gap-6 rounded-lg px-2 text-[13.5px] hover:bg-muted lg:h-8";

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { supabase, workspace } = context;
  const [params, { document }] = await Promise.all([searchParams, loadCustomization()]);
  const ledgerOptions = optionsOf(document, "transactions", "ledger"), usualGroup = ledgerOptions.text("group"), daysAskedFor = params.group === "day" && usualGroup !== "day";
  const paybackShareId = z.uuid().safeParse(params.paybackShare).data;
  const viewId = parseViewId(params.view);
  const urlFilters = parseTransactionParams({ ...params, group: params.group ?? usualGroup });
  const loadLedger = (filters: ParsedTransactionParams) => {
    const table = ledgerTable(filters);
    const { column, ascending } = SORT_ORDER[filters.sort];
    const query = scopeLedger(supabase.from(table).select("id, version, posted_on, description, amount_minor::text, currency_code, status, kind, note, account_id, category_id, merchant_id, tags, event_name, review_reasons", { count: "exact" })
      .eq("workspace_id", workspace.id), filters).order(column, { ascending }).order("id", { ascending });
    const offset = ((filters.page ?? 1) - 1) * PAGE_SIZE;
    return Promise.all([
      query.range(offset, offset + PAGE_SIZE - 1),
      filters.group ? scopeLedger(supabase.from(table).select("category_id, merchant_id, posted_on, amount_minor::text, currency_code").eq("workspace_id", workspace.id), filters)
        .order("posted_on", { ascending: false }).order("id").limit(GROUP_SCAN_LIMIT) : Promise.resolve(null),
    ]);
  };
  const urlLedger = viewId ? null : loadLedger(urlFilters);
  const [{ data: accounts },{ data: categories }, { data: merchants }, { data: savedViews }, { data: viewRow }] = await Promise.all([
    supabase.from("accounts").select("id, name, currency_code, archived_at").eq("workspace_id", workspace.id).order("name"),
    supabase.from("categories").select("id, name").eq("workspace_id", workspace.id).order("name"),
    supabase.from("merchants").select("id, name").eq("workspace_id", workspace.id).order("name"),
    supabase.from("transaction_views").select("id, name, created_at, version").eq("workspace_id", workspace.id).is("removed_at", null).order("created_at", { ascending: false }).limit(50),
    viewId ? supabase.from("transaction_views").select("id, name, filters").eq("workspace_id", workspace.id).eq("id", viewId).is("removed_at", null).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const activeView = viewRow ? { id: viewRow.id as string, name: viewRow.name as string } : null;
  const viewRows = (savedViews ?? []).map(view => ({ id: view.id, name: view.name, created_at: view.created_at, version: view.version }));
  const activeAccounts = (accounts ?? []).filter(account => !account.archived_at);
  const today = calendarDate(new Date(), workspace.timezone);
  const header = <PageHeader path="/money/transactions" actions={<Drawer trigger={<><Plus className="size-4" aria-hidden="true" />Add</>} triggerLabel="Add transaction" triggerClassName={primaryButton} title="Add transaction" hash="add-transaction" initiallyOpen={params.add === "1"}>
    {activeAccounts.length ? <ManualTransactionForm accounts={activeAccounts} categories={categories ?? []} today={today} requestId={crypto.randomUUID()} /> : <Empty action={<Link className="underline" href="/money/accounts#add-account">Add an account</Link>}>A transaction needs an account.</Empty>}
  </Drawer>} />;

  const scopeError = viewRow ? invalidStoredViewScope(viewRow.filters as unknown) : null;
  if (scopeError && activeView) {
    return <Page>
      {header}
      <section aria-label="Invalid saved view" className="max-w-xl space-y-4">
        <p role="alert" className="text-sm text-danger">{scopeError}</p>
        <p className="text-sm text-muted-foreground">Set the filters again, save a corrected view, then delete this broken view. <Link className="underline" href="/money/transactions">Open transactions</Link></p>
        <SavedViewsPanel views={viewRows} activeViewId={activeView.id} saveDefaults={{}} disableSave />
      </section>
    </Page>;
  }

  let filters: ParsedTransactionParams = urlFilters;
  if (activeView) {
    const saved = savedViewToParams(parseStoredFilters(viewRow!.filters as unknown));
    filters = { ...saved, ...(urlFilters.page ? { page: urlFilters.page } : {}), ...(urlFilters.transactionId ? { transactionId: urlFilters.transactionId } : {}), ...(urlFilters.group ? { group: urlFilters.group } : {}) };
  }
  const [{ data, error, count }, grouped] = await (urlLedger ?? loadLedger(filters));
  if (grouped?.error) throw grouped.error;
  const pageRows = (data ?? []) as LedgerRow[];
  const page = filters.page ?? 1, pageCount = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));

  const accountNames = Object.fromEntries((accounts ?? []).map(account => [account.id, account.name]));
  const categoryNames = Object.fromEntries((categories ?? []).map(row => [row.id, row.name]));
  const merchantNames = Object.fromEntries((merchants ?? []).map(row => [row.id, row.name]));
  const date = (value: string, options: Intl.DateTimeFormatOptions) => new Date(`${value}T00:00:00Z`).toLocaleDateString(workspace.locale, { ...options, timeZone: "UTC" });
  const shortDate = (value: string) => date(value, { day: "numeric", month: "short", ...(value.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const totalsText = (totals: Record<string, string>) => Object.entries(totals).map(([currency, minor]) => `${BigInt(minor) > 0n ? "+" : ""}${formatMoney(minor, currency, workspace.locale)}`).join(" · ");
  const by = filters.group;
  const base = workspace.display_currency, foreignDays = [...pageRows, ...(grouped?.data ?? [])].flatMap(row => row.currency_code === base ? [] : [row.posted_on]).sort();
  const [rates, company] = await Promise.all([foreignDays[0] ? loadRates(supabase, workspace.id, base, { from: foreignDays[0], to: foreignDays.at(-1) ?? today }) : [], sharedWith(supabase, workspace.id, pageRows.map(row => row.id))]);
  const book = rateBook(rates, base);
  const rows = by ? orderByGroup(pageRows, by) : pageRows;
  const byDay = !by && filters.sort.startsWith("date");
  const summaries = by && grouped?.data ? summarizeGroups(grouped.data, by, book) : new Map();
  const groupLabel = (key: string) => by === "month" ? date(`${key}-01`, { month: "long", year: "numeric" }) : key === "none" ? (by === "category" ? "Uncategorized" : "Unknown merchant") : (by === "category" ? categoryNames : merchantNames)[key] ?? "Unknown";
  const dayTotals = (day: string) => {
    const totals: Record<string, string> = {};
    for (const row of rows) if (row.posted_on === day && row.kind !== "transfer") addConverted(totals, row, book);
    return totals;
  };
  const cutDays = new Set([page > 1 ? rows[0]?.posted_on : undefined, page < pageCount ? rows.at(-1)?.posted_on : undefined]);
  const headings = rows.map((row, index): LedgerHeading | null => {
    const previous = rows[index - 1];
    if (by) {
      const key = groupKey(row, by);
      if (previous && groupKey(previous, by) === key) return null;
      const summary = summaries.get(key);
      return { label: groupLabel(key), ...(summary ? { detail: `${summary.count} ${summary.count === 1 ? "transaction" : "transactions"} · ${totalsText(summary.totals)}` } : {}) };
    }
    if (!byDay || previous?.posted_on === row.posted_on) return null;
    const detail = cutDays.has(row.posted_on) || rows[index + 1]?.posted_on !== row.posted_on ? "" : totalsText(dayTotals(row.posted_on));
    return { label: row.posted_on === today ? "Today" : row.posted_on === yesterday ? "Yesterday" : `${date(row.posted_on, { weekday: "short" })} ${shortDate(row.posted_on)}`, ...(detail ? { detail } : {}) };
  });
  const partialGroups = Boolean(grouped?.data && count !== null && count > grouped.data.length);

  const shareable = toQueryParams({ ...filters, page: undefined, transactionId: undefined });
  if (daysAskedFor) shareable.set("group", "day");
  const withParams = (base: URLSearchParams, changes: Record<string, string | null>) => {
    const out = new URLSearchParams(base);
    for (const [key, value] of Object.entries(changes)) if (value === null) out.delete(key); else out.set(key, value);
    return `/money/transactions${out.size ? `?${out}` : ""}`;
  };
  const viewBase = new URLSearchParams(activeView ? { view: activeView.id, ...(filters.group ? { group: filters.group } : daysAskedFor ? { group: "day" } : {}) } : shareable);
  if (paybackShareId) viewBase.set("paybackShare", paybackShareId);
  const current = new URLSearchParams(viewBase);
  if (filters.page) current.set("page", String(filters.page));
  const saveDefaults = Object.fromEntries(toQueryParams({ ...filters, page: undefined, transactionId: undefined, group: undefined }));

  const amountCurrency = (accounts ?? []).find(row => row.id === filters.accountId)?.currency_code ?? workspace.display_currency;
  const bound = (minor: string) => formatMoney(minor.replace(/^-/, ""), amountCurrency, workspace.locale);
  const outflow = filters.direction === "outflow";
  const chips: [string, string][] = [
    ["q", filters.q && `“${filters.q}”`], ["from", filters.from && `From ${shortDate(filters.from)}`], ["to", filters.to && `To ${shortDate(filters.to)}`],
    ["account", filters.accountId && (accountNames[filters.accountId] ?? "Account")],
    ["category", filters.uncategorized ? "Uncategorized" : filters.categoryId && (categoryNames[filters.categoryId] ?? "Category")],
    ["merchant", filters.merchantUnknown ? "Unknown merchant" : filters.merchantId && (merchantNames[filters.merchantId] ?? "Merchant")],
    ["minAmount", filters.minAmountMinor !== undefined && (outflow ? `Up to ${bound(filters.minAmountMinor)}` : `At least ${formatMoney(filters.minAmountMinor, amountCurrency, workspace.locale)}`)],
    ["maxAmount", filters.maxAmountMinor !== undefined && (outflow ? `At least ${bound(filters.maxAmountMinor)}` : `At most ${formatMoney(filters.maxAmountMinor, amountCurrency, workspace.locale)}`)],
    ["direction", filters.direction && (filters.direction === "income" ? "Money in" : "Money out")],
    ["status", filters.status && statusLabel(filters.status)], ["kind", filters.kind && kindLabel(filters.kind)],
    ["tag", filters.tag && `#${filters.tag}`], ["event", filters.eventName],
  ].filter((chip): chip is [string, string] => typeof chip[1] === "string" && chip[1] !== "");
  const closeHref = `/money/transactions${current.size ? `?${current}` : ""}`;
  const menu = (options: { value: string; label: string; href: string; current: boolean }[]) => options.map(option => <Link key={option.label} href={option.href} scroll={false} aria-current={option.current ? "true" : undefined} className={menuItem}>{option.label}{option.current && <Check className="size-4" aria-hidden="true" />}</Link>);

  return <Page>
    {header}
    {paybackShareId && <p className="mb-5 text-sm text-muted-foreground">Open the payment that settles it. <Link className="underline" href="/money/people">Cancel</Link></p>}
    {/^[0-9a-f-]{36}$/i.test(params.undone ?? "") ? <Suspense fallback={null}><RestoreManualEntry entryId={params.undone!} /></Suspense> : null}
    {viewId && !activeView ? <p role="alert" className="mb-5 text-sm">That saved view no longer exists.</p> : null}
    {/^\d+$/.test(params.applied ?? "") ? <p role="status" className="mb-5 rounded-xl bg-muted px-4 py-3 text-sm">Updated {params.applied} {params.applied === "1" ? "transaction" : "transactions"}. <a className="underline" href="#editing-history">Undo</a> · <Link className="underline" href="/ai">Back to chat</Link></p> : null}
    <PageSections page="transactions" context={context} sections={{
    flow: <Suspense fallback={<div className="h-[84px]" />}>
      <LedgerFlow db={supabase} workspaceId={workspace.id} filters={filters} today={today} currency={amountCurrency} locale={workspace.locale} hrefFor={range => withParams(shareable, { from: range?.from ?? null, to: range?.to ?? null })} />
    </Suspense>,
    ledger: <div><div className="flex items-center gap-1">
      <FilterBar key={shareable.toString()} values={Object.fromEntries(shareable)} accounts={accounts ?? []} categories={categories ?? []} merchants={merchants ?? []} displayCurrency={workspace.display_currency} timezone={workspace.timezone} />
      <DetailsMenu label="View" summary={<><ListFilter className="size-4" aria-hidden="true" /><span className="max-sm:sr-only">View</span></>} summaryClassName={barButton} panelClassName="absolute right-0 top-full z-30 mt-2 w-52 rounded-xl border border-border bg-card p-1.5 shadow-[0_16px_48px_-12px_rgb(0_0_0/0.3)]">
        <nav aria-label="Group by">{menu(GROUPS.map(option => ({ ...option, current: (filters.group ?? "") === option.value, href: withParams(viewBase, { group: option.value || (usualGroup === "day" ? null : "day"), page: null }) })))}</nav>
        <nav aria-label="Sort by" className="mt-1.5 border-t border-border pt-1.5">{menu(SORTS.map(option => ({ ...option, current: filters.sort === option.value, href: withParams(shareable, { sort: option.value === DEFAULT_SORT ? null : option.value }) })))}</nav>
      </DetailsMenu>
      <details className="relative"><summary aria-label="Saved views" className={`${barButton} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}><Bookmark className={`size-4 ${activeView ? "fill-current" : ""}`} aria-hidden="true" /></summary>
        <div className="absolute right-0 top-full z-30 mt-2 w-72 rounded-xl border border-border bg-card p-1.5 shadow-[0_16px_48px_-12px_rgb(0_0_0/0.3)]"><SavedViewsPanel views={viewRows} activeViewId={activeView?.id ?? null} saveDefaults={saveDefaults} /></div></details>
    </div>
    {(activeView || chips.length > 0) && <ul aria-label="Active filters" className="mt-3 flex flex-wrap items-center gap-1.5">
      {activeView ? <li className="inline-flex h-7 items-center gap-1.5 px-1 text-[13px] font-medium"><Bookmark className="size-3.5 fill-current" aria-hidden="true" />{activeView.name}</li> : null}
      {chips.map(([key, label]) => <li key={key}><Link href={withParams(shareable, { [key]: null })} scroll={false} aria-label={`Remove filter ${label}`} className="inline-flex h-7 items-center gap-1 rounded-full bg-muted pl-3 pr-2 text-[13px] hover:bg-foreground/10">{label}<X className="size-3.5 text-muted-foreground" aria-hidden="true" /></Link></li>)}
      <li className="ml-1 flex items-center gap-3 text-[13px] text-muted-foreground">{count !== null && <span>{count.toLocaleString(workspace.locale)}</span>}<Link href="/money/transactions" className="hover:text-foreground">Clear</Link></li>
    </ul>}
    <div className="mt-6 min-w-0">
      {partialGroups && <p className="mb-3 text-[13px] text-muted-foreground">Totals cover the latest {grouped?.data?.length.toLocaleString(workspace.locale)} of {count?.toLocaleString(workspace.locale)}.</p>}
      {error ? <p role="alert">Could not load transactions: {error.message}</p> : rows.length ? <LedgerTable rows={rows} headings={headings} dates={byDay ? null : Object.fromEntries(rows.map(row => [row.posted_on, shortDate(row.posted_on)]))} accountNames={accountNames} categories={categories ?? []} merchants={merchants ?? []} company={company}
        query={current.toString()} openId={filters.transactionId ?? null} closeHref={closeHref} locale={workspace.locale} requestId={crypto.randomUUID()} columns={ledgerOptions.list("columns")} />
        : <Empty action={<Link className="underline" href={chips.length ? "/money/transactions" : "/import"}>{chips.length ? "Clear filters" : "Import a statement"}</Link>}>{chips.length ? "Nothing matches." : "No transactions yet."}</Empty>}
      <div className="mt-6"><LedgerPagination page={page} pageCount={pageCount} href={to => withParams(viewBase, { page: to > 1 ? String(to) : null })} /></div>
    </div></div>,
    edits: <div id="editing-history" className="scroll-mt-24 empty:hidden"><Suspense fallback={null}><EditingHistory query={current.toString()} names={{ categories: categoryNames, merchants: merchantNames }} /></Suspense></div>,
    }} />
    {filters.transactionId ? <Suspense key={filters.transactionId} fallback={<aside aria-label="Loading transaction" data-inspector className={inspectorPanel} />}>
      <TransactionDrawer id={filters.transactionId} query={current.toString()} linkSearch={params.linkSearch?.trim().slice(0, 200) ?? ""} linkPanel={params.linkPanel} accountNames={accountNames} categories={categories ?? []} merchants={merchants ?? []} paybackRefreshFailed={params.paybackRefresh === "failed"} paybackShareId={paybackShareId} split={params.split === "1"} />
    </Suspense> : null}
  </Page>;
}
