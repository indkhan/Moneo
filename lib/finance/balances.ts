import { cache } from "react";
import type { ReadonlyDb, WorkspaceRelation, Db } from "@/lib/database";
import { allPages } from "@/lib/all-pages";
import { calendarDate, daysBefore } from "./calendar";
import { buildSourceCoverage, type loadSourceCoverageMetadata } from "./source-coverage";
import { z } from "zod";
import type { StoredRate } from "./fx";

export type BalanceAccount = { id: string; name: string; currency_code: string; type?: string; archived_at?: string | null; version?: number };
export type BalanceSnapshot = { id?: string; account_id: string; amount_minor: string | number; currency_code: string; as_of: string; provenance: string;
  boundary_kind?: string; source_transaction_id?: string | null; covered_transactions?: CoveredTransaction[] | null; balance_type?: string | null;
  actor_id?: string | null; undone_at?: string | null; version?: number; created_at?: string };
export type BalanceTransaction = { id: string; account_id: string; amount_minor: string | number; currency_code: string; posted_on: string; status: string;
  posted_at?: string | null; source_transaction_ids?: string[]; version?: number; description?: string;
  kind?: string; review_reasons?: string[]; canonical_amount_minor?: string | number; pending_released_minor?: string };
export type CoveredTransaction = { id: string; version: number; amount_minor: string; currency_code: string; posted_on: string; posted_at: string | null };
export function coveredTransaction(row: BalanceTransaction): CoveredTransaction {
  return { id: row.id, version: row.version ?? 0, amount_minor: exactMinor(row.amount_minor).toString(),
    currency_code: row.currency_code, posted_on: row.posted_on, posted_at: row.posted_at ? new Date(row.posted_at).toISOString() : null };
}
export function balanceReviewRows(ledger: BalanceTransaction[], accountId: string, asOf: string, timeZone: string) {
  const today = calendarDate(asOf, timeZone);
  return ledger.filter(row => row.account_id === accountId && row.status === "posted" && exactMinor(row.amount_minor) !== 0n &&
    (row.posted_at ? calendarDate(row.posted_at, timeZone) === today && Date.parse(row.posted_at) <= Date.parse(asOf) : row.posted_on === today))
    .map(coveredTransaction).sort((a, b) => a.id.localeCompare(b.id));
}
function boundaryEvidence(snapshot: BalanceSnapshot) {
  if ((snapshot.boundary_kind ?? "date_only") === "date_only") return "date_only";
  return JSON.stringify([snapshot.boundary_kind, snapshot.source_transaction_id ?? null,
    [...(snapshot.covered_transactions ?? [])].map(row => coveredTransaction({ ...row, account_id: snapshot.account_id, status: "posted" })).sort((a, b) => a.id.localeCompare(b.id))]);
}
function exactMinor(value: string | number): bigint {
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw new Error("Unsafe numeric balance evidence");
  return BigInt(value);
}
export const latestSnapshotFirst = (a: BalanceSnapshot, b: BalanceSnapshot) => Date.parse(b.as_of) - Date.parse(a.as_of)
  || (Date.parse(b.created_at ?? "") - Date.parse(a.created_at ?? "") || 0) || (b.id ?? "").localeCompare(a.id ?? "");
const conflictingSnapshots = (snapshot: BalanceSnapshot, candidates: BalanceSnapshot[]) => candidates.filter(item => Date.parse(item.as_of) === Date.parse(snapshot.as_of)
  && (item.currency_code !== snapshot.currency_code || exactMinor(item.amount_minor) !== exactMinor(snapshot.amount_minor) || boundaryEvidence(item) !== boundaryEvidence(snapshot)));
export function rowAgainstSnapshot(row: BalanceTransaction, postingDate: string, snapshot: BalanceSnapshot, boundaryDate: string, observedDuringDay: boolean): "inside" | "after" {
  if (postingDate < boundaryDate) return "inside";
  if (snapshot.boundary_kind === "reviewed_activity" && postingDate === boundaryDate) {
    if (!row.posted_at || Date.parse(row.posted_at) <= Date.parse(snapshot.as_of)) throw new Error("Same-day activity was not covered by the booked balance review");
    return "after";
  }
  if (row.posted_at && snapshot.boundary_kind === "after_transaction" && snapshot.source_transaction_id) {
    const postingTime = Date.parse(row.posted_at), boundaryTime = Date.parse(snapshot.as_of);
    if (postingTime < boundaryTime) return "inside";
    if (postingTime === boundaryTime) {
      if (row.source_transaction_ids?.includes(snapshot.source_transaction_id)) return "inside";
      throw new Error("Same-timestamp ledger has no evidenced order relative to the snapshot");
    }
    return "after";
  }
  if (postingDate === boundaryDate && !(row.posted_at && observedDuringDay && Date.parse(row.posted_at) > Date.parse(snapshot.as_of))) return "inside";
  return "after";
}
export function coveredRows(snapshot: BalanceSnapshot, ledger: BalanceTransaction[]) {
  const covered = new Set<string>();
  if (snapshot.boundary_kind !== "reviewed_activity") return covered;
  if (!Array.isArray(snapshot.covered_transactions)) throw new Error("Reviewed activity evidence is missing");
  const rowsById = new Map(ledger.filter(row => row.account_id === snapshot.account_id && row.status === "posted").map(row => [row.id, row]));
  for (const receipt of snapshot.covered_transactions) {
    const row = rowsById.get(receipt.id);
    if (covered.has(receipt.id) || !row || JSON.stringify(coveredTransaction(row)) !== JSON.stringify(coveredTransaction({ ...receipt, account_id: snapshot.account_id, status: "posted" })) ||
        row.currency_code !== snapshot.currency_code || (row.posted_at && Date.parse(row.posted_at) > Date.parse(snapshot.as_of)))
      throw new Error("Reviewed activity changed; review the booked balance again");
    covered.add(receipt.id);
  }
  return covered;
}
export function resolveBalances<T extends BalanceAccount>(accounts: T[], snapshots: BalanceSnapshot[], ledger: BalanceTransaction[], asOf: string, timeZone: string, sourceMetadata?: Awaited<ReturnType<typeof loadSourceCoverageMetadata>>) {
  const today = calendarDate(asOf, timeZone);
  const asOfMs = Date.parse(asOf);
  const snapshotsByAccount = new Map<string, BalanceSnapshot[]>();
  for (const snapshot of snapshots) {
    if (snapshot.undone_at) continue;
    const ms = Date.parse(snapshot.as_of);
    if (!Number.isFinite(ms) || ms > asOfMs) continue;
    let list = snapshotsByAccount.get(snapshot.account_id);
    if (!list) snapshotsByAccount.set(snapshot.account_id, list = []);
    list.push(snapshot);
  }
  const ledgerByAccount = new Map<string, BalanceTransaction[]>();
  for (const row of ledger) {
    let list = ledgerByAccount.get(row.account_id);
    if (!list) ledgerByAccount.set(row.account_id, list = []);
    list.push(row);
  }
  const resolved = accounts.map(account => {
    const candidates = (snapshotsByAccount.get(account.id) ?? []).sort(latestSnapshotFirst);
    const snapshot = candidates[0];
    const balance = { amount_minor: null as string | null, snapshot_amount_minor: null as string | null,
      estimated_amount_minor: null as string | null, currency_code: account.currency_code,
      snapshot_currency_code: snapshot?.currency_code ?? null, as_of: snapshot?.as_of ?? null,
      evaluated_at: asOf, provenance: snapshot?.provenance ?? null, balance_type: snapshot?.balance_type ?? null, status: "missing" as "current" | "stale" | "ambiguous" | "missing",
      warnings: [] as string[], reconciled_rows: 0, unconfirmed_rows: 0, snapshot_valid: false,
      conflicts: [] as { amount_minor: string; currency_code: string; recorded_at: string | null; provenance: string }[] };
    if (!snapshot) { balance.warnings.push("No dated balance at or before the evaluation time"); return { ...account, balance }; }
    try {
      const amount = exactMinor(snapshot.amount_minor);
      balance.snapshot_amount_minor = amount.toString();
      if (snapshot.currency_code !== account.currency_code) throw new Error("Snapshot currency differs from account currency");
      balance.conflicts = conflictingSnapshots(snapshot, candidates).map(item => ({ amount_minor: exactMinor(item.amount_minor).toString(), currency_code: item.currency_code, recorded_at: item.created_at ?? null, provenance: item.provenance }));
      if (balance.conflicts.length) balance.warnings.push("Conflicting balances on the same date; using the most recently recorded one");
      balance.snapshot_valid = true;
      const boundaryDate = calendarDate(snapshot.as_of, timeZone);
      const observedDuringDay = calendarDate(new Date(Date.parse(snapshot.as_of) - 1).toISOString(), timeZone) === boundaryDate;
      const accountLedger = ledgerByAccount.get(account.id) ?? [];
      const covered = coveredRows(snapshot, accountLedger);
      let estimate = amount;
      for (const row of accountLedger) {
        if (row.status !== "posted" || covered.has(row.id)) continue;
        const postingDate = row.posted_at ? calendarDate(row.posted_at, timeZone) : row.posted_on;
        if (postingDate < boundaryDate || postingDate > today ||
            (row.posted_at && Date.parse(row.posted_at) > asOfMs)) continue;
        const delta = exactMinor(row.amount_minor);
        if (delta === 0n) continue;
        if (rowAgainstSnapshot(row, postingDate, snapshot, boundaryDate, observedDuringDay) === "inside") {
          if (postingDate === boundaryDate && boundaryDate === today && snapshot.actor_id && (snapshot.boundary_kind ?? "date_only") === "date_only") balance.unconfirmed_rows++;
          continue;
        }
        if (row.currency_code !== account.currency_code) throw new Error("Ledger currency differs from account currency");
        estimate += delta;
        balance.reconciled_rows++;
      }
      balance.estimated_amount_minor = estimate.toString();
      balance.status = boundaryDate === today ? "current" : "stale";
      if (balance.unconfirmed_rows) balance.warnings.push(`Not confirmed to include today's ${balance.unconfirmed_rows === 1 ? "posting" : `${balance.unconfirmed_rows} postings`}; confirm today's activity when you set the balance`);
      balance.amount_minor = estimate.toString();
    } catch (error) {
      balance.status = "ambiguous";
      balance.estimated_amount_minor = null;
      balance.warnings.push(error instanceof Error ? error.message : "Invalid balance evidence");
    }
    return { ...account, balance };
  });
  return resolved.map(account => ({ ...account, sourceCoverage: buildSourceCoverage({
    from: account.balance.as_of ? calendarDate(account.balance.as_of, timeZone) : "0001-01-01", to: today,
    accountId: account.id, currencyCode: account.currency_code, ledgerBasis: "balance_activity",
  }, (ledgerByAccount.get(account.id) ?? []).map(row => ({ ...row, kind: row.kind ?? "ordinary" })), sourceMetadata?.imports, sourceMetadata?.sources) }));
}
export function shownBalance(balance: ReturnType<typeof resolveBalances>[number]["balance"]) {
  if (balance.status === "current") return { amount: balance.amount_minor, label: balance.unconfirmed_rows ? "Unconfirmed" : "Current" };
  if (balance.status === "stale") return { amount: balance.estimated_amount_minor, label: "Estimated" };
  if (balance.status === "ambiguous") return { amount: balance.snapshot_amount_minor, label: "Check the balance" };
  return { amount: null, label: "No balance" };
}
export function balanceWindows(accounts: Pick<BalanceAccount, "id">[], snapshots: BalanceSnapshot[], asOf: string) {
  return accounts.flatMap(({ id }) => {
    const [latest] = snapshots.filter(item => item.account_id === id && !item.undone_at && Date.parse(item.as_of) <= Date.parse(asOf)).sort(latestSnapshotFirst);
    if (!latest) return [];
    const dayBefore = daysBefore(new Date(latest.as_of).toISOString().slice(0, 10), 1);
    return [{ accountId: id, from: (latest.covered_transactions ?? []).reduce((from, row) => row.posted_on < from ? row.posted_on : from, dayBefore) }];
  });
}
type BalanceEvidence = { accounts: BalanceAccount[]; snapshots: BalanceSnapshot[]; ledger: BalanceTransaction[]; asOf: string };
type RawLedgerRow = BalanceTransaction & { transaction_sources?: { source_transaction_id: string }[] };
type LinkFeeRow = { transaction_id: string; fee_minor: string; treatment: string; transaction_links: { undone_at: string | null } };
type ResolutionRow = { pending_transaction_id: string | null; released_minor: string; undone_at: string | null };
const tableRows = <T>(db: ReadonlyDb, workspaceId: string, table: WorkspaceRelation, columns: string) =>
  allPages<T>((from, to, count) => db.from(table).select(columns, count ? { count } : undefined).eq("workspace_id", workspaceId).order("id").range(from, to));
export const requestNow = cache(() => new Date().toISOString());
export const loadBalanceAccounts = cache((db: ReadonlyDb, workspaceId: string) =>
  tableRows<BalanceAccount>(db, workspaceId, "accounts", "id, name, type, currency_code, archived_at, version"));
const loadBalanceSnapshots = cache((db: ReadonlyDb, workspaceId: string) =>
  tableRows<BalanceSnapshot>(db, workspaceId, "balance_snapshots", "id, account_id, amount_minor::text, currency_code, as_of, provenance, boundary_kind, balance_type, source_transaction_id, covered_transactions, actor_id, undone_at, version, created_at"));
const loadLinkFees = cache((db: ReadonlyDb, workspaceId: string) =>
  tableRows<LinkFeeRow>(db, workspaceId, "transaction_link_fees", "id, transaction_id, fee_minor::text, treatment, transaction_links!inner(undone_at)"));
const loadBalancePendingResolutions = cache((db: ReadonlyDb, workspaceId: string) =>
  tableRows<ResolutionRow>(db, workspaceId, "pending_hold_resolutions", "id, pending_transaction_id, released_minor::text, undone_at"));
const loadFullLedger = cache((db: ReadonlyDb, workspaceId: string) =>
  allPages<RawLedgerRow>((from, to, count) => db.from("transactions")
    .select("id, account_id, amount_minor::text, currency_code, posted_on, posted_at, status, version, description, kind, review_reasons, transaction_sources(source_transaction_id)", count ? { count } : undefined)
    .eq("workspace_id", workspaceId).order("id").range(from, to)));
export async function loadBalanceEvidence(db: ReadonlyDb, workspaceId: string, asOf: string, only?: "current"): Promise<BalanceEvidence> {
  const dated = Promise.all([loadBalanceAccounts(db, workspaceId), loadBalanceSnapshots(db, workspaceId)]);
  const windows = only && balanceWindows(...await dated, asOf);
  const ledgerRows = () => !windows ? loadFullLedger(db, workspaceId) : allPages<RawLedgerRow>((from, to, count) =>
    db.from("transactions").select("id, account_id, amount_minor::text, currency_code, posted_on, posted_at, status, version, description, kind, review_reasons, transaction_sources(source_transaction_id)", count ? { count } : undefined)
      .eq("workspace_id", workspaceId)
      .or(windows.map(({ accountId, from: day }) => `and(account_id.eq.${accountId},or(posted_on.gte.${day},posted_at.gte.${day}))`).join(","))
      .order("id").range(from, to));
  const [[accounts, snapshots], ledger, fees, resolutions] = await Promise.all([dated, windows?.length === 0 ? [] : ledgerRows(),
    loadLinkFees(db, workspaceId), loadBalancePendingResolutions(db, workspaceId),
  ]);
  const released = new Map<string, bigint>();
  for (const resolution of resolutions) if (!resolution.undone_at && resolution.pending_transaction_id) {
    released.set(resolution.pending_transaction_id, (released.get(resolution.pending_transaction_id) ?? 0n) + exactMinor(resolution.released_minor));
  }
  const additionalFees = new Map<string, bigint>();
  for (const fee of fees) {
    if (fee.treatment !== "additional" || fee.transaction_links.undone_at !== null) continue;
    const amount = exactMinor(fee.fee_minor);
    if (amount <= 0n) throw new Error("Invalid verified additional fee");
    additionalFees.set(fee.transaction_id, (additionalFees.get(fee.transaction_id) ?? 0n) + amount);
  }
  return { accounts, snapshots, ledger: ledger.map(row => {
    const additionalFee = additionalFees.get(row.id);
    return { ...row,
      pending_released_minor: (released.get(row.id) ?? 0n).toString(),
      canonical_amount_minor: row.amount_minor,
      amount_minor: additionalFee === undefined ? row.amount_minor : (exactMinor(row.amount_minor) - additionalFee).toString(),
      source_transaction_ids: row.transaction_sources?.map(source => source.source_transaction_id) ?? [] };
  }), asOf };
}

export const closingAnswerSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("moved"), targetAccountId: z.uuid() }),
  z.object({ outcome: z.literal("cash"), targetAccountId: z.uuid().optional() }),
  z.object({ outcome: z.literal("gone") }),
]);
export type ClosingAnswer = z.infer<typeof closingAnswerSchema>;
const MOVED_TO = "Closing balance moved to ";
export const closingMovedTo = (text?: string) => text?.startsWith(MOVED_TO) ? text.slice(MOVED_TO.length) : null;
type Account = { id: string; name: string; type?: string; currency_code: string; archived_at?: string | null };
export const closingTargets = <T extends Account>(account: Account, accounts: T[]) => accounts.filter(other => other.id !== account.id && !other.archived_at && other.currency_code === account.currency_code);
export function closingPlan(account: Account, balanceMinor: bigint, answer: ClosingAnswer, accounts: Account[], isBankSynced: (target: Account) => boolean = () => false) {
  if (balanceMinor === 0n) throw new Error("This account has no money to account for");
  const targets = closingTargets(account, accounts);
  if (answer.outcome === "gone") return { out: { amountMinor: -balanceMinor, description: "Closing balance gone" }, into: null, target: null, createCash: false };
  let target: Account | null;
  let createCash = false;
  if (answer.outcome === "moved") {
    target = targets.find(other => other.id === answer.targetAccountId) ?? null;
    if (!target) throw new Error(`Choose another ${account.currency_code} account`);
  } else {
    const cash = targets.filter(other => other.type === "cash");
    target = answer.targetAccountId ? cash.find(other => other.id === answer.targetAccountId) ?? null : cash.length === 1 ? cash[0] ?? null : null;
    if (!target && (answer.targetAccountId || cash.length > 1)) throw new Error("Choose a Cash account");
    createCash = !target;
  }
  const name = target?.name ?? "Cash";
  const out = { amountMinor: -balanceMinor, description: `${MOVED_TO}${name}`.slice(0, 500) };
  if (answer.outcome === "moved" && target && isBankSynced(target)) return { out, into: null, target, createCash };
  return { out, into: { amountMinor: balanceMinor, description: `Closing balance from ${account.name}`.slice(0, 500) }, target, createCash };
}

export async function syncedAccounts(db: Db, workspaceId: string) {
  const { data, error } = await db.from("bank_connection_accounts").select("account_id, bank_connections!inner(status)").eq("workspace_id", workspaceId).not("account_id", "is", null).neq("bank_connections.status", "revoked");
  if (error) throw new Error(error.message);
  const ids = new Set((data ?? []).map(row => row.account_id));
  return (accountId: string) => ids.has(accountId);
}

const minor = z.string().regex(/^\d{1,19}$/).refine(value => BigInt(value) <= 9223372036854775807n, "Amount exceeds supported integer range");
export const pendingSettlementSchema = z.object({
  pendingId: z.uuid(), pendingVersion: z.number().int().min(0).max(2147483647),
  expectedReleasedMinor: minor, releasedMinor: minor.refine(value => BigInt(value) > 0n, "Release must be positive"),
  note: z.string().trim().min(1).max(500), requestId: z.uuid(),
}).strict();
export type PendingResolution = { id: string; released_minor: string; operation: string; note: string; undone_at: string | null };
export function releasedPendingMinor(resolutions: PendingResolution[]): bigint {
  return resolutions.reduce((total, row) => total + (row.undone_at ? 0n : BigInt(row.released_minor)), 0n);
}
export async function loadPendingResolutions(db: Db, workspaceId: string, pendingId: string): Promise<PendingResolution[]> {
  const rows: PendingResolution[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = await db.from("pending_hold_resolutions").select("id, released_minor::text, operation, note, undone_at")
      .eq("workspace_id", workspaceId).eq("pending_transaction_id", pendingId).order("id").range(offset, offset + 499);
    if (page.error) throw page.error;
    rows.push(...page.data as PendingResolution[]);
    if (page.data.length < 500) return rows;
  }
}

type CachedRange = { from: string; to: string; promise: Promise<StoredRate[]> };
const rateCache = cache(() => new WeakMap<ReadonlyDb, Map<string, CachedRange[]>>());
export function loadRates(db: ReadonlyDb, workspaceId: string, currency: string, period: { from: string; to: string }): Promise<StoredRate[]> {
  const memo = rateCache();
  let byKey = memo.get(db);
  if (!byKey) memo.set(db, byKey = new Map());
  const key = `${workspaceId}:${currency}`;
  const ranges = byKey.get(key) ?? [];
  const covered = ranges.find(item => item.from <= period.from && item.to === period.to);
  if (covered) return covered.promise;
  const promise = (async () => {
    const { data, error } = await db.rpc("exchange_rates_for", { p_workspace_id: workspaceId, p_currency: currency, p_from: period.from, p_to: period.to });
    if (error) throw error;
    return data ?? [];
  })();
  const entry: CachedRange = { from: period.from, to: period.to, promise };
  ranges.push(entry);
  byKey.set(key, ranges);
  promise.catch(() => { const at = ranges.indexOf(entry); if (at >= 0) ranges.splice(at, 1); });
  return promise;
}
