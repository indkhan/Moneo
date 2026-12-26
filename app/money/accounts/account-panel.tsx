import { randomUUID } from "node:crypto";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { NetWorthChart } from "@/components/forecast-chart";
import { SafeForm } from "@/components/app-shell";
import { Inspector, quietAction } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { closingTargets, balanceReviewRows, shownBalance, type BalanceSnapshot, type loadBalanceEvidence, type resolveBalances } from "@/lib/finance/balances";
import { calendarDate } from "@/lib/finance/calendar";
import { formatInputAmount } from "@/lib/finance/format";
import { AccountForm, BalanceForm, RenameSuggestion } from "./account-form";
import { undoBalanceSafely, addOwnAccountSafely, findTransfersSafely, removeOwnAccountSafely } from "./actions";
import { suggestAccountName, typeLabel } from "./naming";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { Drawer } from "@/components/ui/drawer";
import { maskAccountNumber } from "@/lib/iban";

export type Resolved = ReturnType<typeof resolveBalances>[number];
const heading = "mb-3 mt-9 text-[15px] font-semibold tracking-[-0.015em]";
export function AccountPanel({ account, accounts, evidence, source, synced, bankSynced, locale, timeZone }: {
  account: Resolved; accounts: Resolved[]; evidence: Awaited<ReturnType<typeof loadBalanceEvidence>>; source: string; synced: boolean; bankSynced: (account: { id: string }) => boolean; locale: string; timeZone: string;
}) {
  const { money, date, dayMonth } = displayFormat(locale, timeZone), { balance, currency_code: currency } = account, { amount, label } = shownBalance(balance);
  const today = calendarDate(evidence.asOf, timeZone), yearAgo = calendarDate(new Date(Date.parse(evidence.asOf) - 365 * 86400000), timeZone);
  const snapshots = evidence.snapshots.filter(row => row.account_id === account.id).sort((a, b) => Date.parse(b.created_at ?? b.as_of) - Date.parse(a.created_at ?? a.as_of) || (b.id ?? "").localeCompare(a.id ?? ""));
  const latest = snapshots[0], newest = snapshots.find(row => !row.undone_at), entered = snapshots.filter((row): row is BalanceSnapshot & { id: string } => Boolean(row.actor_id && row.id)).slice(0, 5);
  const trend = balanceTrend(snapshots, account.id, currency, timeZone, yearAgo, amount !== null && balance.status !== "ambiguous" ? { date: today, value: BigInt(amount) } : undefined);
  const suggestion = suggestAccountName(account.name), editable = { id: account.id, name: account.name, type: account.type ?? "checking", version: account.version ?? 1, archived_at: account.archived_at ?? null };
  const descriptions = new Map(evidence.ledger.map(row => [row.id, row.description]));
  const warn = balance.status === "ambiguous" ? "Enter what your bank shows now. Moneo can’t tell if that day’s payments are already in it." : balance.conflicts.length ? `Another balance that day said ${balance.conflicts.map(other => money(other.amount_minor, other.currency_code)).join(", ")}.` : balance.unconfirmed_rows ? `${balance.warnings.at(-1)}.` : null;
  return <Inspector label={account.name} closeHref="/money/accounts">
    <h2 className="text-lg font-semibold tracking-[-0.02em]">{account.name}</h2>
    <p className="mt-0.5 text-[13px] text-muted-foreground">{[typeLabel(account.type), source, currency, account.archived_at && "Archived"].filter(Boolean).join(" · ")}</p>
    <p className="mt-5"><span className="display-figure text-[34px]">{amount === null ? "—" : money(amount, currency)}</span></p>
    <p className={`mt-2 text-[13px] ${balance.status === "missing" || balance.status === "ambiguous" ? "text-warning" : "text-muted-foreground"}`}>{label}{balance.as_of && `, from ${dayMonth(balance.as_of)}`}</p>
    {warn && <p className="mt-3 text-sm text-warning">{warn}</p>}
    {trend.length > 1 && <div className="mt-6"><NetWorthChart label={`${account.name} balance`} byDate points={trend.map(point => ({ date: point.date, label: date(point.date), amount: money(point.value, currency), y: Number(point.value) }))} /></div>}
    <div className="-ml-2 mt-4"><Link href={`/money/transactions?account=${account.id}`} className={quietAction}>Transactions<ChevronRight className="size-3.5" aria-hidden="true" /></Link>
      <Link href={`/plan?account=${account.id}`} className={quietAction}>Forecast<ChevronRight className="size-3.5" aria-hidden="true" /></Link></div>
    {!account.archived_at && !synced && <><h3 className={heading}>Update balance</h3>
      <BalanceForm accountId={account.id} name={account.name} currency={currency} today={today} requestId={randomUUID()} expectedSnapshotId={latest?.id ?? ""} expectedVersion={latest?.version ?? 0} placeholder={amount !== null ? formatInputAmount(amount, currency) : "0.00"}
        review={balanceReviewRows(evidence.ledger, account.id, evidence.asOf, timeZone).map(covered => ({ id: covered.id, covered, label: `${descriptions.get(covered.id) ?? "Payment"} · ${money(covered.amount_minor, covered.currency_code)}` }))} />
      {entered.length > 0 && <ul className="mt-4 divide-y divide-border text-[13px]">{entered.map(row => <li key={row.id} className="flex min-h-10 items-center justify-between gap-3">
        <span className={row.undone_at ? "text-muted-foreground line-through" : undefined}>{money(row.amount_minor, row.currency_code)} <span className="text-muted-foreground">on {date(calendarDate(row.as_of, timeZone))}</span></span>
        {!row.undone_at && row.id === newest?.id && latest && <SafeForm action={undoBalanceSafely}><input type="hidden" name="snapshotId" value={row.id} /><input type="hidden" name="expectedVersion" value={row.version ?? 1} /><input type="hidden" name="expectedLatestId" value={latest.id} /><input type="hidden" name="expectedLatestVersion" value={latest.version ?? 1} />
          <button aria-label={`Undo balance of ${money(row.amount_minor, row.currency_code)}`} className={`${quietAction} -mr-2`}>Undo</button></SafeForm>}</li>)}</ul>}</>}
    <h3 className={heading}>Details</h3>
    {suggestion && <div className="mb-4"><RenameSuggestion account={editable} suggestion={suggestion} requestId={randomUUID()} /></div>}
    <AccountForm key={`${account.id}:${account.version}`} account={editable} requestId={randomUUID()} moneyLeft={balance.amount_minor !== null && BigInt(balance.amount_minor) !== 0n ? money(balance.amount_minor, currency) : null}
      targets={closingTargets(account, accounts).map(target => ({ id: target.id, name: target.name, type: target.type, bankSynced: bankSynced(target) }))} />
  </Inspector>;
}

export function balanceTrend(snapshots: BalanceSnapshot[], accountId: string, currency: string, timeZone: string, from: string, current?: Point): Point[] {
  const byDay = new Map<string, { at: number; value: bigint }>();
  for (const row of snapshots) {
    if (row.account_id !== accountId || row.undone_at || row.currency_code !== currency) continue;
    const at = Date.parse(row.as_of);
    if (!Number.isFinite(at)) continue;
    const day = calendarDate(row.as_of, timeZone);
    const prior = byDay.get(day);
    if (!prior || at >= prior.at) byDay.set(day, { at, value: BigInt(row.amount_minor) });
  }
  const days = [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, { value }]) => ({ date, value }));
  const start = days.findIndex(point => point.date >= from);
  const points = start === -1 ? days.slice(-1) : days.slice(Math.max(0, start - 1));
  if (current && (!points.length || points.at(-1)!.date < current.date)) points.push(current);
  else if (current && points.at(-1)!.date === current.date) points[points.length - 1] = current;
  return points;
}

type Identifier = { id: string; account_id: string | null; iban: string | null; label: string };
function transferResult(transfers?: string) {
  const [linked = NaN, marked = NaN, skipped = NaN] = (transfers ?? "").split("-").map(Number);
  if (![linked, marked, skipped].every(Number.isSafeInteger)) return null;
  const found = linked + marked;
  return `${found ? `${found} ${found === 1 ? "transfer" : "transfers"} found` : "No new transfers"}${skipped ? `, ${skipped} to link by hand` : ""}.`;
}
export function OwnAccounts({ identifiers, banked, accounts, transfers }: { identifiers: Identifier[]; banked: { iban: string; name: string }[]; accounts: { id: string; name: string }[]; transfers?: string }) {
  const result = transferResult(transfers), linked = (id: string | null) => id ? accounts.find(account => account.id === id)?.name ?? "Archived account" : "Not in Moneo";
  return <Drawer title="Your own IBANs" trigger="Your own IBANs" triggerClassName={`${quietAction} -ml-2`} hash="own-accounts" initiallyOpen={!!transfers}>
    <p className="text-sm text-muted-foreground">Money between these is a transfer, not spending.</p>
    <ul className="mt-4 divide-y divide-border text-sm">
      {banked.map(item => <li key={item.iban} className="flex min-h-11 items-center justify-between gap-3"><span className="min-w-0 truncate">{item.name}</span><span className="text-muted-foreground">{maskAccountNumber(item.iban)}</span></li>)}
      {identifiers.map(item => <li key={item.id} className="flex min-h-11 items-center justify-between gap-3"><span className="min-w-0 truncate">{item.label} {item.iban ? maskAccountNumber(item.iban) : ""}<span className="block text-xs text-muted-foreground">{linked(item.account_id)}</span></span>
        <SafeForm action={removeOwnAccountSafely}><input type="hidden" name="id" value={item.id} /><button aria-label={`Remove ${item.label}`} className={`${ghostButton} -mr-3`}>Remove</button></SafeForm></li>)}
    </ul>
    <SafeForm action={findTransfersSafely} className="mt-4 flex flex-wrap items-center gap-3"><button className={outlineButton}>Find transfers</button>{result && <p role="status" className="text-sm">{result} <Link className="underline underline-offset-2" href="/money/transactions?kind=transfer">See them</Link></p>}</SafeForm>
    <h3 className="mb-3 mt-8 text-[15px] font-semibold">Add an IBAN</h3>
    <SafeForm action={addOwnAccountSafely} className="grid gap-4">
      <label className={fieldLabel}>IBAN<input name="iban" required maxLength={42} autoComplete="off" spellCheck={false} className={control} /></label>
      <label className={fieldLabel}>Name<input name="label" required maxLength={120} className={control} /></label>
      <label className={fieldLabel}>Account<select name="accountId" className={control}><option value="">Not in Moneo</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
      <button className={primaryButton}>Add</button>
    </SafeForm>
  </Drawer>;
}

export type Point = { date: string; value: bigint };
export function Sparkline({ points, label }: { points: Point[]; label: string }) {
  if (points.length < 2) return <span className="w-20" />;
  const values = points.map(point => Number(point.value)), low = Math.min(...values), span = Math.max(...values) - low || 1;
  const times = points.map(point => Date.parse(point.date)), start = times[0] ?? 0, width = (times.at(-1) ?? 0) - start || 1;
  return <svg role="img" aria-label={label} viewBox="0 0 80 24" preserveAspectRatio="none" className="h-6 w-20 overflow-visible text-muted-foreground"><polyline fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"
    points={points.map((point, index) => `${(((times[index] ?? start) - start) / width * 80).toFixed(1)},${(22 - (Number(point.value) - low) / span * 20).toFixed(1)}`).join(" ")} /></svg>;
}
