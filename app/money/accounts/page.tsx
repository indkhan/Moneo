import { randomUUID } from "node:crypto";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { ConnectedArea, type ConnectionsData } from "@/components/connected-banks";
import { PageSections } from "@/components/customize/page-sections";
import { control, fieldLabel, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { OpenEnableBanking } from "@/components/bank-credentials";
import { ScalableCard } from "@/components/scalable-connection";
import { Figure, Figures } from "@/components/ui/figure";
import { InBase } from "@/components/ui/in-base";
import { Empty, listRow, Page, PageHeader, quietAction, Section } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { loadBankConnections } from "@/lib/bank/connections";
import { displayFormat } from "@/lib/display-format";
import { loadBalanceEvidence, resolveBalances, shownBalance } from "@/lib/finance/balances";
import { calendarDate } from "@/lib/finance/calendar";
import { formatMoney } from "@/lib/finance/format";
import { rateBook } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/balances";
import { maskAccountNumber } from "@/lib/iban";
import type { ScalablePortfolio } from "@/lib/scalable/portfolio";
import { cn } from "@/lib/utils";
import { MissingRates } from "../../plan/currency/missing-rates";
import { AccountPanel, type Resolved } from "./account-panel";
import { addAccountSafely, undoMoneyMetadataSafely } from "./actions";
import { AddAccountPanel } from "./add-account-panel";
import { balanceTrend } from "./history";
import { LINK_ACCOUNTS, SCALABLE_RESULTS } from "@/lib/sync-problems";
import { accountTypes, typeLabel } from "./naming";
import { OwnAccounts } from "./own-accounts";
import { ScalableLiveToggle } from "./scalable-live-toggle";
import { Sparkline } from "./sparkline";

export const metadata = { title: "Accounts" };

const TREND_DAYS = 90;
type Params = { account?: string; transfers?: string; saved?: string; bank?: string; scalable?: string; connect?: string };
type MetaEvent = { id: string; entity_type: string; entity_id: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; created_at: string; undone_at: string | null; undo_of: string | null };

function describeEvent(event: MetaEvent) {
  const before = event.before ?? {}, after = event.after ?? {};
  const changes = [
    before.name !== after.name && before.name && after.name ? `was “${before.name}”` : null,
    before.type !== after.type && before.type && after.type ? `${before.type} → ${after.type}` : null,
    Boolean(before.archived_at) !== Boolean(after.archived_at) ? (after.archived_at ? "archived" : "restored") : null,
    Boolean(before.removed_at) !== Boolean(after.removed_at) ? (after.removed_at ? "removed" : "restored") : null,
  ].filter(Boolean);
  return { name: String(after.name ?? before.name ?? ""), change: changes.join(", ") || (event.before ? "changed" : "added") };
}

export default async function AccountsPage({ searchParams }: { searchParams?: Promise<Params> } = {}) {
  const params = (await searchParams) ?? {}, context = await requireWorkspace(), { supabase, workspace, settings } = context, { id, timezone: timeZone, locale, display_currency: base } = workspace;
  const asOf = new Date().toISOString(), today = calendarDate(asOf, timeZone);
  const [evidence, { data: bankAccounts, error: bankError }, { data: identifiers, error: identifierError }, { data: scalable }, { data: fileSources, error: sourceError }, connections, rates] = await Promise.all([
    loadBalanceEvidence(supabase, id, asOf, params.account ? undefined : "current"),
    supabase.from("bank_connection_accounts").select("connection_id,provider_account_uid,account_id,asks_account_id,account_name,currency_code,iban,last_booked_on,bank_connections(status)").eq("workspace_id", id),
    supabase.from("own_account_identifiers").select("id,account_id,iban,label").eq("workspace_id", id).order("created_at"),
    supabase.from("scalable_connections").select("portfolio").eq("workspace_id", id).in("status", ["active", "expired", "error"]).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("data_sources").select("account_id").eq("workspace_id", id).eq("kind", "file").not("account_id", "is", null),
    loadBankConnections(supabase, id),
    loadRates(supabase, id, base, { from: today, to: today }),
  ]);
  if (bankError || identifierError || sourceError) throw new Error("Could not load account identifiers");
  const { money, dayMonth } = displayFormat(locale, timeZone), trendFrom = calendarDate(new Date(Date.parse(evidence.asOf) - TREND_DAYS * 86400000), timeZone);
  const accounts = resolveBalances(evidence.accounts, evidence.snapshots, evidence.ledger, evidence.asOf, timeZone).sort((a, b) => a.name.localeCompare(b.name, locale));
  const active = accounts.filter(account => !account.archived_at), archived = accounts.filter(account => account.archived_at);
  const live = (bankAccounts ?? []).filter(connected => connected.bank_connections?.status !== "revoked");
  const synced = new Set((bankAccounts ?? []).map(connected => connected.account_id)), stillFed = new Set(live.map(connected => connected.account_id));
  const isSynced = (account: { id: string }) => synced.has(account.id), isFed = (account: { id: string }) => stillFed.has(account.id);
  const imported = new Set([...(fileSources ?? []).map(source => source.account_id), ...evidence.snapshots.filter(snapshot => snapshot.provenance === "import").map(snapshot => snapshot.account_id)]);
  const sourceOf = (account: Resolved) => isFed(account) ? "Synced" : isSynced(account) ? "Bank disconnected" : imported.has(account.id) ? "Imported" : "Entered by hand";

  const totals = new Map<string, bigint>();
  let uncounted = 0;
  const book = rateBook(rates, base), withoutRate = new Set<string>();
  for (const account of active) {
    const { amount } = shownBalance(account.balance);
    if (amount === null || account.balance.status === "ambiguous") { uncounted += 1; continue; }
    totals.set(account.currency_code, (totals.get(account.currency_code) ?? 0n) + BigInt(amount));
  }
  const together = book.total(totals, today, withoutRate);

  const row = (account: Resolved, detail = sourceOf(account)) => {
    const { amount, label } = shownBalance(account.balance), attention = account.balance.status === "missing" || account.balance.status === "ambiguous";
    const trend = balanceTrend(evidence.snapshots, account.id, account.currency_code, timeZone, trendFrom, amount !== null && !attention ? { date: today, value: BigInt(amount) } : undefined);
    const saved = params.saved === `balance:${account.id}` || params.saved === `account:${account.id}`;
    return <li key={account.id} id={`account-${account.id}`} className="scroll-mt-6"><Link href={`/money/accounts?account=${account.id}`} scroll={false} aria-label={account.name} aria-current={params.account === account.id ? "true" : undefined} className={cn(listRow, "aria-current:bg-muted")}>
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{account.name}</span><span className="block truncate text-xs text-muted-foreground">{[typeLabel(account.type), detail].filter(Boolean).join(" · ")}</span></span>
      {saved && <span role="status" className="text-xs text-success">Saved</span>}
      <span className="max-sm:hidden"><Sparkline points={trend} label={`${account.name}, last ${TREND_DAYS} days`} /></span>
      <span className="w-32 shrink-0 text-right">{amount === null ? <span className="block">—</span> : <InBase minor={BigInt(amount)} currency={account.currency_code} book={book} date={today} locale={locale} />}{(attention || account.balance.status === "stale") && <span className={cn("block text-xs", attention ? "text-warning" : "text-muted-foreground")}>{attention ? label : account.balance.as_of && dayMonth(account.balance.as_of)}</span>}</span>
      <ChevronRight className="size-4 text-subtle" aria-hidden="true" /></Link></li>;
  };
  const fedIds = new Set<string>();
  const feeds = Object.fromEntries([...new Set(live.map(connected => connected.connection_id))].map(connectionId => [connectionId, <ul key={connectionId}>{live.filter(connected => connected.connection_id === connectionId).map(connected => {
    const account = accounts.find(item => item.id === connected.account_id), number = connected.iban ? maskAccountNumber(connected.iban) : "";
    if (!account) return <li key={connected.provider_account_uid} className="flex min-h-12 items-center justify-between gap-3 text-sm"><span className="truncate font-medium">{connected.account_name}</span>{connected.asks_account_id ? <Link href={`/money/arrivals/bank/${connectionId}`} className={quietAction}>1 question<ChevronRight className="size-3.5" aria-hidden="true" /></Link> : <span className="text-muted-foreground">Waiting for the first sync</span>}</li>;
    fedIds.add(account.id);
    return row(account, account.name.includes(number) ? "" : number);
  })}</ul>]));
  const others = active.filter(account => !fedIds.has(account.id)), portfolio = (scalable?.portfolio ?? null) as ScalablePortfolio | null;
  const picked = params.account ? accounts.find(account => account.id === params.account) : undefined, connect = params.connect === "bank" || params.connect === "scalable" ? params.connect : undefined;
  const notice = params.bank === "error" ? "The bank didn’t connect. Try again." : params.bank === "invalid" ? "That sign-in expired. Try again." : null;
  const nothing = !active.length && !connections.connections.length && !scalable;

  return <Page>
    <PageHeader path="/money/accounts" actions={<AddAccountPanel initial={connect}><SafeForm action={addAccountSafely} className="grid grid-cols-2 gap-x-3 gap-y-4">
      <label className={`${fieldLabel} col-span-2`}>Name<input name="name" className={control} maxLength={120} required autoFocus /></label>
      <label className={fieldLabel}>Type<select name="type" className={control}>{accountTypes.map(type => <option key={type} value={type}>{typeLabel(type)}</option>)}</select></label>
      <label className={fieldLabel}>Currency<input name="currency" className={`${control} uppercase`} defaultValue={workspace.display_currency} pattern="[A-Za-z]{3}" maxLength={3} required /></label>
      <button className={`${primaryButton} col-span-2`}>Add</button></SafeForm></AddAccountPanel>} />
    {params.bank === "unlinked" && <p role="alert" className="mb-10 text-sm text-danger">The bank sent no accounts. {LINK_ACCOUNTS} <OpenEnableBanking /></p>}
    {params.scalable && params.scalable !== "connected" && !scalable && <p role="alert" className="mb-10 text-sm text-danger">{SCALABLE_RESULTS[params.scalable] ?? SCALABLE_RESULTS.error}</p>}
    <PageSections page="accounts" context={context} sections={{
    totals: totals.size > 0 && <><Figures><Figure label="In your accounts" value={formatMoney(together, base, locale)} highlight note={uncounted > 0 ? <a href="#needs-balance" className="text-warning underline-offset-2 hover:underline">{uncounted} without a balance</a> : undefined} />
      {totals.size > 1 && [...totals].map(([currency, amount]) => <Figure key={currency} size="small" label={currency} value={formatMoney(amount, currency, locale)} />)}</Figures>
      <MissingRates currencies={[...withoutRate]} to={base} className="mt-3" /></>,
    connected: nothing ? <>{notice && <p role="alert" className="mb-4 text-sm text-danger">{notice}</p>}<Empty action={<Link href="/money/accounts?connect=bank" className={quietAction}>Connect a bank<ChevronRight className="size-3.5" aria-hidden="true" /></Link>}>No accounts yet.</Empty></>
      : <ConnectedArea locale={locale} timeZone={timeZone} notice={notice} openedAt={evidence.asOf} initial={connections as ConnectionsData} feeds={feeds} scalable={scalable ? <ScalableCard key="scalable" locale={locale} timeZone={timeZone} setting={<ScalableLiveToggle live={settings.artifact_scalable_data === "live"} />}>
        <Link href="/money/wealth" className={listRow}><span className="flex-1 font-medium">Investments</span>{portfolio && <span>{money(portfolio.totalMinor, portfolio.currency)}</span>}<ChevronRight className="size-4 text-subtle" aria-hidden="true" /></Link></ScalableCard> : null} />,
    kept: others.length > 0 && <Section title={fedIds.size || scalable ? "Kept by you" : "Accounts"} id="needs-balance"><ul>{others.map(account => row(account, imported.has(account.id) || isSynced(account) ? sourceOf(account) : ""))}</ul></Section>,
    more: <div className="space-y-2">
      <OwnAccounts key={params.transfers ?? ""} identifiers={identifiers ?? []} accounts={active.map(account => ({ id: account.id, name: account.name }))} transfers={params.transfers} banked={(bankAccounts ?? []).flatMap(item => item.iban ? [{ iban: item.iban, name: accounts.find(account => account.id === item.account_id)?.name ?? item.account_name }] : [])} />
      {archived.length > 0 && <details open={archived.some(account => params.saved === `account:${account.id}`)} className="text-sm"><summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">Archived {archived.length}</summary><ul className="mt-2">{archived.map(account => row(account))}</ul></details>}
      <AccountHistory accounts={accounts} />
    </div>,
    }} />
    {picked && <AccountPanel key={picked.id} account={picked} accounts={accounts} evidence={evidence} source={sourceOf(picked)} synced={isSynced(picked)} bankSynced={isFed} locale={locale} timeZone={timeZone} />}
  </Page>;
}

async function AccountHistory({ accounts }: { accounts: Resolved[] }) {
  const { supabase, workspace: { id, locale, timezone } } = await requireWorkspace();
  const { data: history, error: historyError } = await supabase.from("money_metadata_events").select("id,entity_type,entity_id,before,after,created_at,undone_at,undo_of").eq("workspace_id", id).order("created_at", { ascending: false }).limit(30);
  if (historyError) throw new Error("Could not load account and saved view history");
  const viewIds = [...new Set((history ?? []).filter(event => event.entity_type === "transaction_view" && !event.undone_at && !event.undo_of).map(event => event.entity_id))];
  const { data: views, error: viewsError } = viewIds.length ? await supabase.from("transaction_views").select("id,version").eq("workspace_id", id).in("id", viewIds) : { data: [], error: null };
  if (viewsError) throw new Error("Could not load account and saved view history");
  const versions = new Map<string, number>([...accounts.map(account => [account.id, account.version ?? 1] as const), ...(views ?? []).map(view => [view.id, view.version] as const)]);
  const events = (history ?? []) as MetaEvent[], latest = new Map<string, number>(), { dateTime } = displayFormat(locale, timezone);
  for (const event of events) if (!event.undone_at && !event.undo_of) latest.set(event.entity_id, Math.max(latest.get(event.entity_id) ?? 0, Number(event.after?.version ?? 0)));
  if (!events.length) return null;
  return <details className="text-sm"><summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">History</summary>
    <ul className="mt-2 divide-y divide-border">{events.map(event => { const { name, change } = describeEvent(event), undoable = !event.undone_at && !event.undo_of && versions.has(event.entity_id) && Number(event.after?.version ?? 0) >= (latest.get(event.entity_id) ?? 0);
      return <li key={event.id} className="flex min-h-11 items-center justify-between gap-3 py-1.5"><span className="min-w-0 truncate">{name}{event.entity_type === "account" ? "" : " view"} <span className="text-muted-foreground">· {[change, dateTime(event.created_at), event.undone_at ? "Undone" : event.undo_of && "Undo"].filter(Boolean).join(" · ")}</span></span>
        {undoable && <SafeForm action={undoMoneyMetadataSafely}><input type="hidden" name="eventId" value={event.id} /><input type="hidden" name="version" value={versions.get(event.entity_id)} /><input type="hidden" name="requestId" value={randomUUID()} /><button aria-label={`Undo ${name} ${change}`} className={quietAction}>Undo</button></SafeForm>}</li>; })}</ul></details>;
}
