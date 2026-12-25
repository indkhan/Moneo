"use workflow";

import { createHash } from "node:crypto";
import { sleep } from "workflow";
import { start } from "workflow/api";
import { EnableBankingError, enableBankingClient, type BankTransaction, type EnableBankingClient, type PsuContext } from "@/lib/bank/enable-banking";
import { bankRawRows } from "@/lib/bank/normalize";
import { bankObservation, bankPayments, bankStatement } from "@/lib/bank/statement";
import { askWhichAccount, knownAccount, knownPayments, loadRegister, openQuestion, ownIbans } from "@/lib/bank/accounts";
import { serviceDb } from "@/lib/service-db";
import { calendarDate, daysBefore } from "@/lib/finance/calendar";
import { claimBankSync, holdBankSync, releasedLease } from "@/lib/bank/sync-lease";
import { ALIGNED_SPACING_MS, accountDue } from "@/lib/bank/sync-state";
import { loadWorkspaceSettings } from "@/lib/settings";
import { startPassAfter } from "@/lib/organize/start-pass";
import { importFile } from "@/workflows/import-file";
import { log, logInfo } from "@/lib/log";

type BankImport = { importId: string; rowCount: number; uid: string; lastBookedOn: string };
type BankObservation = { uid: string; amountMinor: string; balanceType: string; asOf: string };
type Staged = { imports: BankImport[]; observations: BankObservation[]; fetched: number; transactions: number; failed: number; problem: string | null; ended: boolean; retryAt: string | null };

const FIRST_SYNC_RETRIES = 3;
const FIRST_SYNC_RETRY_MS = 20 * 60_000;

export async function syncBankConnection(connectionId: string, workspaceId: string, leaseToken: string, psu?: PsuContext, aligned = false) {
  "use workflow";
  const retryAt = await syncAttempt(connectionId, workspaceId, leaseToken, psu, false, aligned);
  if (retryAt) await scheduleFirstSyncRetry(connectionId, workspaceId, 1, retryAt);
}

export async function retryFirstBankSync(connectionId: string, workspaceId: string, attempt: number, at: string) {
  "use workflow";
  await sleep(new Date(at));
  const leaseToken = await claimLeaseStep(connectionId, workspaceId);
  if (!leaseToken) return;
  const retryAt = await syncAttempt(connectionId, workspaceId, leaseToken, undefined, true);
  if (retryAt && attempt < FIRST_SYNC_RETRIES) await scheduleFirstSyncRetry(connectionId, workspaceId, attempt + 1, retryAt);
}

const finishBankSyncReadsTheStoredImportStatus = () => {};
const hourlyBacklogCheckPicksUpTheRows = () => {};

async function syncAttempt(connectionId: string, workspaceId: string, leaseToken: string, psu: PsuContext | undefined, firstSyncRetry: boolean, aligned = false) {
  const staged = await stageBankImports(connectionId, workspaceId, leaseToken, psu, firstSyncRetry, aligned);
  for (const item of staged.imports) {
    try { await importFile(item.importId, workspaceId, item.rowCount, 1, false); } catch { finishBankSyncReadsTheStoredImportStatus(); }
    await holdLeaseStep(connectionId, leaseToken);
  }
  if (staged.imports.length) {
    try { await sortStep(workspaceId, staged.imports.map(item => item.importId), psu || firstSyncRetry ? "import" : "sync"); } catch { hourlyBacklogCheckPicksUpTheRows(); }
  }
  await finishBankSync(connectionId, workspaceId, leaseToken, staged);
  return staged.retryAt;
}

async function claimLeaseStep(connectionId: string, workspaceId: string) {
  "use step";
  return claimBankSync(serviceDb(), connectionId, workspaceId);
}

async function holdLeaseStep(connectionId: string, leaseToken: string) {
  "use step";
  await holdBankSync(serviceDb(), connectionId, leaseToken);
}

async function scheduleFirstSyncRetry(connectionId: string, workspaceId: string, attempt: number, at: string) {
  "use step";
  await start(retryFirstBankSync, [connectionId, workspaceId, attempt, at]);
}

async function sortStep(workspaceId: string, importIds: string[], trigger: "import" | "sync") {
  "use step";
  await startPassAfter(serviceDb(), workspaceId, importIds, trigger);
}

const FULL_HISTORY_FROM = "2000-01-01";
const refetchFrom = (lastBookedOn: string) => daysBefore(lastBookedOn, 7);
async function bookedSince(client: EnableBankingClient, uid: string, lastBookedOn: string | null, today: string, psu?: PsuContext) {
  if (lastBookedOn) return client.bookedTransactions(uid, refetchFrom(lastBookedOn), psu);
  try { return await client.bookedTransactions(uid, FULL_HISTORY_FROM, psu); } catch (error) {
    if (!(error instanceof EnableBankingError) || error.expired || error.rateLimited || error.status === 401 || error.status === 403 || error.status < 400 || error.status >= 500) throw error;
    return client.bookedTransactions(uid, daysBefore(today, 90), psu);
  }
}

const CONSENT_ENDED = "Bank consent expired; reconnect to keep syncing";
const APP_KEY_PROBLEM = "Enable Banking rejected the App ID or private key. Check them under Accounts → Connect; syncing resumes once they work.";
const APP_KEY_WAIT_MS = 6 * 3_600_000;

function transient(error: unknown) {
  return !(error instanceof EnableBankingError) || error.rateLimited || error.status === 0 || error.status === 408 || error.status >= 500;
}

async function unauthorizedCause(client: EnableBankingClient): Promise<"app" | "consent" | "unknown"> {
  try { await client.application(); return "consent"; } catch (error) {
    return error instanceof EnableBankingError && (error.status === 401 || error.status === 403) ? "app" : "unknown";
  }
}

async function stageBankImports(connectionId: string, workspaceId: string, leaseToken: string, psu: PsuContext | undefined, firstSyncRetry: boolean, aligned: boolean): Promise<Staged> {
  "use step";
  logInfo("sync", "bank.sync_start", "Bank sync started", { connectionId, firstSyncRetry, aligned, fromOwner: psu !== undefined }, { workspaceId });
  const db = serviceDb();
  const staged: Staged = { imports: [], observations: [], fetched: 0, transactions: 0, failed: 0, problem: null, ended: true, retryAt: null };
  if (!(await holdBankSync(db, connectionId, leaseToken))) return staged;
  const connection = await db.from("bank_connections").select("status, valid_until, aspsp_name").eq("id", connectionId).eq("workspace_id", workspaceId).single();
  if (connection.error) throw new Error(connection.error.message);
  if (connection.data.status !== "active") return staged;
  if (connection.data.valid_until !== null && Date.parse(connection.data.valid_until) <= Date.now()) {
    await db.from("bank_connections").update({ status: "expired", last_error: CONSENT_ENDED }).eq("id", connectionId);
    return staged;
  }
  staged.ended = false;
  const accounts = await db.from("bank_connection_accounts").select("provider_account_uid, currency_code, account_name, account_id, asks_account_id, last_booked_on, last_attempted_at, next_allowed_at").eq("connection_id", connectionId);
  if (accounts.error) throw new Error(accounts.error.message);
  let register = await loadRegister(db, workspaceId);
  const now = Date.now();
  const due = accounts.data.filter(account => !openQuestion(register, account)).filter(account => firstSyncRetry
    ? !account.last_booked_on && accountDue({ ...account, last_attempted_at: null }, false, now)
    : accountDue(account, !!psu, now, aligned ? ALIGNED_SPACING_MS : undefined));
  if (!due.length) return staged;
  const settings = await loadWorkspaceSettings(db, workspaceId);
  const client = await enableBankingClient();
  const instant = new Date(), today = calendarDate(instant, settings.timezone), asked = new Set<string>();
  for (const account of due) {
    const attemptedAt = new Date().toISOString();
    const saveAccount = async (values: Record<string, unknown>) => {
      const saved = await db.from("bank_connection_accounts").update({ last_attempted_at: attemptedAt, ...values })
        .eq("connection_id", connectionId).eq("provider_account_uid", account.provider_account_uid);
      if (saved.error) throw new Error(saved.error.message);
    };
    staged.fetched++;
    try {
      const uid = account.provider_account_uid;
      const settle = async (accountId: string | null) => {
        const settled = await db.rpc("settle_bank_account", { p_connection_id: connectionId, p_provider_account_uid: uid, ...(accountId ? { p_account_id: accountId } : {}) });
        if (settled.error) throw new Error(settled.error.message);
        register = await loadRegister(db, workspaceId);
        return settled.data;
      };
      const earlier = account.account_id ? null : knownAccount(register, { connection_id: connectionId, provider_account_uid: uid });
      const booked = account.last_booked_on ?? earlier?.lastBookedOn ?? null;
      let accountId = account.account_id ?? (earlier ? await settle(earlier.accountId) : null);
      if (earlier?.lastBookedOn) await saveAccount({ last_booked_on: earlier.lastBookedOn });
      const observation = bankObservation(await client.balances(uid, psu), account.currency_code, instant, settings.timezone);
      const transactions = await bookedSince(client, uid, booked, today, psu);
      staged.transactions += transactions.length;
      if (!accountId) {
        const question = await askWhichAccount(db, workspaceId, register, { name: connection.data.aspsp_name, uid, currency: account.currency_code, balanceMinor: observation ? BigInt(observation.amountMinor) : null, asked },
          bankPayments(transactions).map(entry => entry.payment));
        if (question) {
          asked.add(question.accountId);
          await saveAccount({ asks_account_id: question.accountId, asks_matches: question.matches, next_allowed_at: null, last_error: null });
          continue;
        }
        accountId = await settle(null);
      }
      if (observation) staged.observations.push({ uid, ...observation });
      const accountName = register.accounts.find(item => item.id === accountId)?.name ?? account.account_name;
      const item = await stageImport(db, workspaceId, { uid, accountId, accountName, currencyCode: account.currency_code }, transactions, settings.timezone, today, ownIbans(register), booked);
      if (item) staged.imports.push(item);
      await saveAccount({ next_allowed_at: null, last_error: null });
    } catch (error) {
      if (error instanceof EnableBankingError && (error.expired || error.status === 401)) {
        const cause = error.expired ? "consent" : await unauthorizedCause(client);
        if (cause === "consent") {
          await db.from("bank_connections").update({ status: "expired", last_error: CONSENT_ENDED }).eq("id", connectionId);
          return { ...staged, ended: true };
        }
        if (cause === "app") {
          const held = await db.from("bank_connection_accounts").update({ next_allowed_at: new Date(now + APP_KEY_WAIT_MS).toISOString() }).eq("connection_id", connectionId);
          if (held.error) throw new Error(held.error.message);
          return { ...staged, failed: staged.failed + 1, problem: APP_KEY_PROBLEM };
        }
      }
      staged.failed++;
      const limited = error instanceof EnableBankingError && error.rateLimited, asksToWait = error instanceof EnableBankingError ? error.retryAfter : undefined;
      const nextAllowed = now + (asksToWait ?? (limited ? 3600 : 0)) * 1000;
      const reason = limited ? "The bank rate limit was reached; Moneo retries by itself." : String(error instanceof Error ? error.message : error);
      await saveAccount({ next_allowed_at: nextAllowed > now ? new Date(nextAllowed).toISOString() : null, last_error: reason.slice(0, 1000) });
      if (!account.last_booked_on && transient(error))
        staged.retryAt = new Date(Math.max(nextAllowed, now + FIRST_SYNC_RETRY_MS, staged.retryAt ? Date.parse(staged.retryAt) : 0)).toISOString();
    }
  }
  return staged;
}

async function stageImport(db: ReturnType<typeof serviceDb>, workspaceId: string, account: { uid: string; accountId: string; accountName: string; currencyCode: string },
  transactions: BankTransaction[], timezone: string, today: string, own: ReadonlySet<string>, booked: string | null): Promise<BankImport | null> {
  const first = bankPayments(transactions).map(entry => entry.payment.date).sort()[0];
  const statement = first ? bankStatement(transactions, { ...account, calendarTimezone: timezone }, await knownPayments(db, workspaceId, account.accountId, first), { to: today, ...(booked ? { from: refetchFrom(booked) } : {}) }) : null;
  if (!statement) return null;
  if (statement.rowCount > 10_000) throw new Error("Bank returned more than 10,000 transactions for one account");
  const bytes = Buffer.from(statement.csv, "utf8");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const storagePath = `${workspaceId}/${hash}.csv`;
  const upload = await db.storage.from("imports").upload(storagePath, bytes, { contentType: "text/csv", upsert: false });
  if (upload.error && !/already exists|duplicate/i.test(upload.error.message)) throw new Error(upload.error.message);
  const inserted = await db.from("imports").insert({ workspace_id: workspaceId, filename: `${account.accountName} bank sync ${today}.csv`, storage_path: storagePath,
    file_hash: hash, origin: "bank", status: "queued", mapping: statement.mapping, route_accounts: { [`[${JSON.stringify(account.accountName)}, ${JSON.stringify(account.currencyCode)}]`]: account.accountId }, total_rows: statement.rowCount }).select("id").single();
  let importId = inserted.data?.id as string | undefined;
  if (inserted.error) {
    if (inserted.error.code !== "23505") throw new Error(inserted.error.message);
    const existing = await db.from("imports").select("id, status").eq("workspace_id", workspaceId).eq("file_hash", hash).neq("status", "undone").single();
    if (existing.error) throw new Error(existing.error.message);
    importId = existing.data.status === "queued" ? existing.data.id : undefined;
  }
  if (importId) {
    const rawRows = bankRawRows(workspaceId, importId, statement.sources, own);
    for (let offset = 0; offset < rawRows.length; offset += 500) {
      const saved = await db.from("bank_transaction_raw").upsert(rawRows.slice(offset, offset + 500), { onConflict: "import_id,row_number", ignoreDuplicates: true });
      if (saved.error) throw new Error(saved.error.message);
    }
  }
  return importId ? { importId, rowCount: statement.rowCount, uid: account.uid, lastBookedOn: statement.lastBookedOn } : null;
}

async function finishBankSync(connectionId: string, workspaceId: string, leaseToken: string, staged: Staged) {
  "use step";
  log({ level: staged.problem ? "warn" : "info", area: "sync", event: "bank.sync_finish", workspaceId,
    message: staged.problem ? `Bank sync finished with a problem: ${staged.problem}` : `Bank sync asked ${staged.fetched} accounts and got ${staged.transactions} transactions`,
    details: { connectionId, fetched: staged.fetched, transactions: staged.transactions, failed: staged.failed, imports: staged.imports.length, observations: staged.observations.length, retryAt: staged.retryAt, ended: staged.ended } });
  const db = serviceDb();
  if (!(await holdBankSync(db, connectionId, leaseToken))) return;
  for (const item of staged.observations) {
    const saved = await db.rpc("record_bank_balance", { p_connection_id: connectionId, p_provider_account_uid: item.uid, p_amount_minor: item.amountMinor, p_as_of: item.asOf, p_balance_type: item.balanceType });
    if (saved.error) throw new Error(saved.error.message);
  }
  let landed = true;
  for (const item of staged.imports) {
    const imported = await db.from("imports").select("status").eq("id", item.importId).eq("workspace_id", workspaceId).single();
    if (imported.error) throw new Error(imported.error.message);
    if (imported.data.status !== "completed") { landed = false; continue; }
    const advanced = await db.from("bank_connection_accounts").update({ last_booked_on: item.lastBookedOn }).eq("connection_id", connectionId).eq("provider_account_uid", item.uid);
    if (advanced.error) throw new Error(advanced.error.message);
  }
  const release = async (values: Record<string, unknown>) => {
    const done = await db.from("bank_connections").update({ ...releasedLease, ...values }).eq("id", connectionId).eq("workspace_id", workspaceId).eq("sync_lease_token", leaseToken);
    if (done.error) throw new Error(done.error.message);
  };
  if (staged.ended) return release({ sync_started_at: null });
  const accounts = await db.from("bank_connection_accounts").select("account_name, last_booked_on, last_error").eq("connection_id", connectionId);
  if (accounts.error) throw new Error(accounts.error.message);
  const problems = [staged.problem, landed ? null : "A bank import did not finish, so its rows aren't in your numbers yet. The next sync retries.",
    ...accounts.data.filter(account => account.last_error).map(account => account.last_booked_on
      ? `${account.account_name}: ${account.last_error}` : `${account.account_name}: its history hasn't been fetched yet. ${account.last_error}`)].filter(Boolean);
  const now = new Date().toISOString(), succeeded = staged.fetched > 0 && !staged.failed && !staged.problem && landed;
  await release({ last_attempted_at: now, last_error: problems.join(" ").slice(0, 1000) || null, ...(succeeded ? { last_synced_at: now } : { sync_started_at: null }) });
}
