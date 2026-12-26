import { type Db, allPages } from "@/lib/database";
import { daysBefore } from "@/lib/finance/calendar";
import { normalizeIban } from "@/lib/iban";
import { samePayments, type BankPayment, type KnownPayment } from "./normalize";
import type { PsuContext } from "./enable-banking";
import { serviceDb } from "@/lib/service-db";
import { randomUUID } from "node:crypto";

type Account = { id: string; name: string; currency_code: string; archived_at: string | null };
export type BankAccountRow = { connection_id: string; provider_account_uid: string; account_name: string; iban: string | null; currency_code: string; account_id: string | null; last_booked_on: string | null;
  bank: string; live: boolean };
export type Register = { accounts: Account[]; banks: BankAccountRow[]; declared: { iban: string; accountId: string | null }[] };
export type AccountQuestion = { accountId: string; matches: number | null };
export async function loadRegister(db: Db, workspaceId: string): Promise<Register> {
  const [accounts, banks, declared] = await Promise.all([
    db.from("accounts").select("id, name, currency_code, archived_at").eq("workspace_id", workspaceId),
    db.from("bank_connection_accounts").select("connection_id, provider_account_uid, account_name, iban, currency_code, account_id, last_booked_on, bank_connections(aspsp_name, aspsp_country, status)").eq("workspace_id", workspaceId),
    db.from("own_account_identifiers").select("iban, account_id").eq("workspace_id", workspaceId),
  ]);
  for (const { error } of [accounts, banks, declared]) if (error) throw new Error(error.message);
  return { accounts: accounts.data ?? [],
    banks: (banks.data ?? []).map(({ bank_connections: connection, ...row }) => ({ ...row, iban: normalizeIban(row.iban ?? ""), bank: JSON.stringify([connection?.aspsp_name, connection?.aspsp_country]), live: connection?.status !== "revoked" })),
    declared: (declared.data ?? []).flatMap(row => { const iban = normalizeIban(row.iban ?? ""); return iban ? [{ iban, accountId: row.account_id }] : []; }) };
}
export const ownIbans = ({ banks, declared }: Register) => new Set([...banks.flatMap(row => row.iban ? [row.iban] : []), ...declared.map(row => row.iban)]);
export const accountWithIban = (register: Register, iban: string | null, currency: string) => !iban ? null
  : [...register.banks.filter(row => row.iban === iban).map(row => row.account_id), ...register.declared.filter(row => row.iban === iban).map(row => row.accountId)].find(id => usable(register, id, currency)) ?? null;
const usable = (register: Register, accountId: string | null, currency: string) => register.accounts.some(account => account.id === accountId && account.currency_code === currency && !account.archived_at);
const fedByAnother = (register: Register, accountId: string | null, uid: string) => register.banks.some(row => row.live && row.account_id === accountId && row.provider_account_uid !== uid);
export function knownAccount(register: Register, bank: Pick<BankAccountRow, "connection_id" | "provider_account_uid">) {
  const row = register.banks.find(item => item.connection_id === bank.connection_id && item.provider_account_uid === bank.provider_account_uid);
  if (!row) return null;
  const others = register.banks.filter(item => item !== row && item.currency_code === row.currency_code && (row.iban ? item.iban === row.iban : !item.iban && item.bank === row.bank && item.account_name === row.account_name));
  const candidates = [...others.map(item => item.account_id), ...register.declared.filter(item => item.iban === row.iban).map(item => item.accountId)];
  const accountId = candidates.find(id => usable(register, id, row.currency_code) && !fedByAnother(register, id, row.provider_account_uid));
  if (!accountId) return null;
  const booked = register.banks.filter(item => item.account_id === accountId).map(item => item.last_booked_on);
  return { accountId, lastBookedOn: booked.filter(date => date !== null).sort().at(-1) ?? null };
}
export const openQuestion = (register: Register, row: { provider_account_uid: string; currency_code: string; account_id: string | null; asks_account_id: string | null }) =>
  !row.account_id && !!row.asks_account_id && usable(register, row.asks_account_id, row.currency_code) && !fedByAnother(register, row.asks_account_id, row.provider_account_uid);
const EVERY_BANK = new Set(["bank", "banking", "account", "konto", "girokonto", "giro", "checking", "savings", "main", "the", "und", "and"]);
const nameWords = (name: string) => (name.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(word => !EVERY_BANK.has(word));
function accountQuestion(bank: { name: string; balanceMinor: bigint | null }, payments: BankPayment[],
  candidates: { id: string; name: string; balanceMinor: bigint | null; payments: { postedOn: string; amountMinor: bigint }[] }[]): AccountQuestion | null {
  const overlaps = candidates.map(account => ({ accountId: account.id, matches: samePayments(payments, account.payments) })).sort((a, b) => b.matches - a.matches);
  if (overlaps[0]?.matches) return overlaps[0];
  const bankWords = new Set(nameWords(bank.name));
  const byHand = candidates.filter(account => !account.payments.length);
  const same = byHand.find(account => account.balanceMinor !== null && account.balanceMinor !== 0n && account.balanceMinor === bank.balanceMinor)
    ?? byHand.find(account => nameWords(account.name).some(word => bankWords.has(word)));
  return same ? { accountId: same.id, matches: null } : null;
}
export async function askWhichAccount(db: Db, workspaceId: string, register: Register, bank: { name: string; uid: string; currency: string; balanceMinor: bigint | null; asked: ReadonlySet<string> }, payments: BankPayment[]) {
  const open = register.accounts.filter(account => usable(register, account.id, bank.currency) && !fedByAnother(register, account.id, bank.uid) && !bank.asked.has(account.id));
  if (!open.length) return null;
  const ids = open.map(account => account.id);
  const [rows, balances] = await Promise.all([
    allPages<{ account_id: string; posted_on: string; amount_minor: string }>((from, to, count) => db.from("transactions").select("account_id, posted_on, amount_minor::text", count ? { count } : undefined)
      .eq("workspace_id", workspaceId).in("account_id", ids).eq("status", "posted").order("id").range(from, to), 1000),
    db.from("balance_snapshots").select("account_id, amount_minor::text, as_of").eq("workspace_id", workspaceId).in("account_id", ids).is("undone_at", null).order("as_of", { ascending: false }).limit(500)]);
  if (balances.error) throw new Error(balances.error.message);
  return accountQuestion(bank, payments, open.map(account => { const balance = balances.data.find(row => row.account_id === account.id);
    return { id: account.id, name: account.name, balanceMinor: balance ? BigInt(balance.amount_minor) : null,
      payments: rows.filter(row => row.account_id === account.id).map(row => ({ postedOn: row.posted_on, amountMinor: BigInt(row.amount_minor) })) }; }));
}
export async function accountWithSamePayments(db: Db, workspaceId: string, accountIds: string[], payments: BankPayment[]) {
  if (!accountIds.length || !payments.length) return null;
  const dates = payments.map(payment => payment.date).sort();
  const rows = await allPages<{ account_id: string; posted_on: string; amount_minor: string }>((from, to, count) => db.from("transactions").select("account_id, posted_on, amount_minor::text", count ? { count } : undefined)
    .eq("workspace_id", workspaceId).in("account_id", accountIds).eq("status", "posted").gte("posted_on", dates[0] ?? "").lte("posted_on", dates.at(-1) ?? "").order("id").range(from, to), 1000);
  return accountIds.map(accountId => ({ accountId, matches: samePayments(payments, rows.filter(row => row.account_id === accountId).map(row => ({ postedOn: row.posted_on, amountMinor: BigInt(row.amount_minor) }))) }))
    .filter(found => found.matches).sort((a, b) => b.matches - a.matches)[0]?.accountId ?? null;
}
const ALIGN_MARGIN_DAYS = 10;
type Stored = { posted_on: string; amount_minor: string; description: string; transaction_sources: { source_transactions: { import_id: string; row_number: number; external_id: string | null } | null }[] };
export async function knownPayments(db: Db, workspaceId: string, accountId: string, since: string): Promise<KnownPayment[]> {
  const rows = await allPages<Stored>((from, to, count) => db.from("transactions")
    .select("posted_on, amount_minor::text, description, transaction_sources(source_transactions(import_id, row_number, external_id))", count ? { count } : undefined)
    .eq("workspace_id", workspaceId).eq("account_id", accountId).eq("status", "posted").gte("posted_on", daysBefore(since, ALIGN_MARGIN_DAYS)).order("id").range(from, to), 1000);
  const stored = rows.map(row => ({ row, sources: row.transaction_sources.flatMap(link => link.source_transactions ? [link.source_transactions] : []) }));
  const imports = [...new Set(stored.flatMap(item => item.sources.map(source => source.import_id)))];
  const bankIds = new Map<string, string>();
  for (let index = 0; index < imports.length; index += 100) {
    const page = await allPages<{ import_id: string; row_number: number; bank_id: string }>((from, to, count) => db.from("bank_transaction_raw").select("import_id, row_number, bank_id", count ? { count } : undefined)
      .eq("workspace_id", workspaceId).in("import_id", imports.slice(index, index + 100)).not("bank_id", "is", null).order("import_id").order("row_number").range(from, to), 1000);
    for (const raw of page) bankIds.set(`${raw.import_id}:${raw.row_number}`, raw.bank_id);
  }
  const ranges = new Map<string, { from: string; to: string }>();
  for (const { row, sources } of stored) for (const { import_id } of sources) {
    const range = ranges.get(import_id);
    ranges.set(import_id, { from: !range || row.posted_on < range.from ? row.posted_on : range.from, to: !range || row.posted_on > range.to ? row.posted_on : range.to });
  }
  return stored.map(({ row, sources }) => {
    const storedIds = sources.flatMap(source => source.external_id ? [source.external_id] : []);
    const covered = sources.flatMap(source => ranges.get(source.import_id) ?? []);
    return { postedOn: row.posted_on, amountMinor: BigInt(row.amount_minor), description: row.description, storedIds,
      bankIds: [...new Set([...storedIds, ...sources.flatMap(source => bankIds.get(`${source.import_id}:${source.row_number}`) ?? [])])],
      from: covered.map(range => range.from).sort()[0] ?? row.posted_on, to: covered.map(range => range.to).sort().at(-1) ?? row.posted_on };
  });
}

export async function startBankSync(connectionId: string, workspaceId: string, psu?: PsuContext, aligned = false) {
  const db = serviceDb();
  const token = await claimBankSync(db, connectionId, workspaceId);
  if (!token) return null;
  try {
    const [{ start }, { syncBankConnection }] = await Promise.all([import("workflow/api"), import("@/workflows/bank-sync")]);
    return await start(syncBankConnection, psu ? [connectionId, workspaceId, token, psu] : aligned ? [connectionId, workspaceId, token, undefined, true] : [connectionId, workspaceId, token]);
  } catch (error) {
    await db.from("bank_connections").update({ ...releasedLease, sync_started_at: null }).eq("id", connectionId).eq("sync_lease_token", token);
    throw error;
  }
}

export async function claimBankSync(db: Db, connectionId: string, workspaceId: string) {
  const token = randomUUID();
  const claimed = await db.rpc("claim_bank_sync", { p_connection_id: connectionId, p_workspace_id: workspaceId, p_token: token });
  if (claimed.error) throw new Error(claimed.error.message);
  return claimed.data === true ? token : null;
}
export async function holdBankSync(db: Db, connectionId: string, token: string) {
  const held = await db.rpc("hold_bank_sync", { p_connection_id: connectionId, p_token: token });
  if (held.error) throw new Error(held.error.message);
  return held.data === true;
}
export const releasedLease = { sync_lease_token: null, sync_lease_until: null };

export const SYNC_STALE_MS = 15 * 60_000;
export function syncRunning(connection: { sync_started_at: string | null; last_synced_at: string | null }, now = Date.now()) {
  if (!connection.sync_started_at) return false;
  const started = Date.parse(connection.sync_started_at);
  return now - started < SYNC_STALE_MS && (!connection.last_synced_at || Date.parse(connection.last_synced_at) < started);
}
const BACKGROUND_SPACING_MS = 20 * 3_600_000;
export const ALIGNED_SPACING_MS = 12 * 3_600_000;
export function accountDue(account: { last_attempted_at: string | null; next_allowed_at: string | null }, ownerPresent: boolean, now = Date.now(), spacing = BACKGROUND_SPACING_MS) {
  if (account.next_allowed_at && Date.parse(account.next_allowed_at) > now) return false;
  return ownerPresent || !account.last_attempted_at || now - Date.parse(account.last_attempted_at) >= spacing;
}
export function nextBackgroundSync(accounts: { last_attempted_at: string | null; next_allowed_at: string | null }[], now = Date.now()) {
  const times = accounts.map(account => Math.max(now, account.last_attempted_at ? Date.parse(account.last_attempted_at) + BACKGROUND_SPACING_MS : now,
    account.next_allowed_at ? Date.parse(account.next_allowed_at) : now));
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}
