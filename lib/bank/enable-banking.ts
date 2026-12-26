import "server-only";
import { createPrivateKey, sign, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { serviceKey, serviceKeyStatus } from "@/lib/service-keys";
import { enableBankingApiUrl, hasBankTokenKey, bankTokenKey, appUrl as defaultAppUrl, dataDir, hasDatabase } from "@/lib/env";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import path from "node:path";
import { logWarn } from "@/lib/log";
import { maskAccountNumber } from "@/lib/iban";
import { serviceDb } from "@/lib/service-db";
import { jsonObject, type Db } from "@/lib/database";
import { nextBackgroundSync, syncRunning } from "./accounts";
import { syncProblems } from "@/lib/utils";

const amountSchema = z.object({ currency: z.string().regex(/^[A-Z]{3}$/), amount: z.string().regex(/^-?\d+(?:\.\d+)?$/) });
const aspspSchema = z.object({
  name: z.string().min(1).max(200),
  country: z.string().regex(/^[A-Z]{2}$/),
  logo: z.string().url().optional().nullable(),
  maximum_consent_validity: z.number().int().positive().optional().nullable(),
  psu_types: z.array(z.string()).optional(),
});
const accountSchema = z.object({
  uid: z.string().min(1).max(200),
  account_id: z.object({ iban: z.string().max(34).optional().nullable() }).passthrough().optional().nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  name: z.string().max(200).optional().nullable(),
  product: z.string().max(200).optional().nullable(),
}).passthrough();
export type BankAccount = z.infer<typeof accountSchema>;
const sessionSchema = z.object({
  session_id: z.string().min(1).max(500),
  accounts: z.array(accountSchema).max(100),
  aspsp: z.object({ name: z.string(), country: z.string() }),
  access: z.object({ valid_until: z.string().datetime({ offset: true }) }),
});
const balanceSchema = z.object({
  balance_amount: amountSchema,
  balance_type: z.string().max(10),
  reference_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});
export type BankBalance = z.infer<typeof balanceSchema>;
const partySchema = z.object({ name: z.string().max(500).optional().nullable() }).passthrough().optional().nullable();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable();
const bankTransactionSchema = z.object({
  entry_reference: z.string().max(500).optional().nullable(),
  transaction_id: z.string().max(500).optional().nullable(),
  transaction_amount: amountSchema,
  credit_debit_indicator: z.enum(["CRDT", "DBIT"]).optional().nullable(),
  status: z.string().max(10),
  booking_date: isoDate,
  value_date: isoDate,
  transaction_date: isoDate,
  creditor: partySchema,
  debtor: partySchema,
  creditor_account: z.object({ iban: z.string().max(34).optional().nullable() }).passthrough().optional().nullable(),
  debtor_account: z.object({ iban: z.string().max(34).optional().nullable() }).passthrough().optional().nullable(),
  remittance_information: z.array(z.string().max(1000)).max(50).optional().nullable(),
  balance_after_transaction: amountSchema.optional().nullable(),
}).passthrough();
export type BankTransaction = z.infer<typeof bankTransactionSchema>;
export class EnableBankingError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string, readonly retryAfter?: number) { super(message); }
  get expired() { return /EXPIRED|REVOKED|CLOSED|INVALID_SESSION/i.test(this.code ?? ""); }
  get rateLimited() { return this.status === 429; }
}
function retryAfterSeconds(value: string | null, now = Date.now()) {
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value.trim()) ? Number(value) : (Date.parse(value) - now) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(Math.ceil(seconds), 86_400) : undefined;
}
export type EnableBankingCredentials = { appId: string; privateKey: string };
async function credentials(): Promise<EnableBankingCredentials | null> {
  const [appId, privateKey] = await Promise.all([serviceKey("enable_banking_app_id"), serviceKey("enable_banking_private_key")]);
  return appId && privateKey ? { appId, privateKey } : null;
}
export async function enableBankingConfigured() {
  return hasBankTokenKey() && !!(await credentials());
}
export function signJwt(appId: string, privateKeyPem: string, now = Math.floor(Date.now() / 1000)): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${encode({ typ: "JWT", alg: "RS256", kid: appId })}.${encode({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat: now, exp: now + 3600 })}`;
  const key = createPrivateKey(privateKeyPem.replace(/\\n/g, "\n"));
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
}
export type PsuContext = { ip: string; userAgent: string };
export async function enableBankingClient(fetcher: typeof fetch = fetch) {
  const saved = await credentials();
  if (!saved) throw new Error("Enable Banking is not set up. Add the App ID and private key under Accounts → Connect.");
  return clientFor(saved, fetcher);
}
export async function checkEnableBankingCredentials(input: EnableBankingCredentials, fetcher: typeof fetch = fetch) {
  try { signJwt(input.appId, input.privateKey); } catch { throw new EnableBankingError(0, "INVALID_PRIVATE_KEY", "That private key could not be read"); }
  await clientFor(input, fetcher).application();
}
function clientFor({ appId, privateKey }: EnableBankingCredentials, fetcher: typeof fetch) {
  const base = enableBankingApiUrl();
  async function call<T>(schema: z.ZodType<T>, method: string, path: string, options: { body?: unknown; psu?: PsuContext } = {}): Promise<T> {
    const response = await fetcher(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${signJwt(appId, privateKey)}`,
        "content-type": "application/json",
        ...(options.psu ? { "psu-ip-address": options.psu.ip, "psu-user-agent": options.psu.userAgent } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    let json: unknown = {};
    try { if (text) json = JSON.parse(text); } catch { json = undefined; }
    if (!response.ok) {
      const error = z.object({ error: z.string().optional(), code: z.union([z.string(), z.number()]).optional(), message: z.string().optional() }).passthrough().safeParse(json);
      const code = error.success ? String(error.data.error ?? error.data.code ?? "") || undefined : undefined;
      throw new EnableBankingError(response.status, code, `Enable Banking ${method} ${path.split("?")[0]} failed (${response.status}${code ? ` ${code}` : ""})`,
        retryAfterSeconds(response.headers.get("retry-after")));
    }
    return schema.parse(json);
  }

  return {
    application: () => call(z.unknown(), "GET", "/application"),
    listAspsps: async (country: string) =>
      (await call(z.object({ aspsps: z.array(aspspSchema) }), "GET", `/aspsps?country=${encodeURIComponent(country)}&psu_type=personal`)).aspsps,
    startAuthorization: (input: { aspsp: { name: string; country: string }; validUntil: Date; state: string; redirectUrl: string; psu?: PsuContext }) =>
      call(z.object({ url: z.string().url(), authorization_id: z.string().optional() }), "POST", "/auth", {
        body: { access: { valid_until: input.validUntil.toISOString() }, aspsp: input.aspsp, state: input.state, redirect_url: input.redirectUrl, psu_type: "personal" },
        psu: input.psu,
      }),
    createSession: (code: string, psu?: PsuContext) => call(sessionSchema, "POST", "/sessions", { body: { code }, psu }),
    deleteSession: (sessionId: string, psu?: PsuContext) => call(z.unknown(), "DELETE", `/sessions/${encodeURIComponent(sessionId)}`, { psu }),
    balances: async (accountUid: string, psu?: PsuContext) =>
      (await call(z.object({ balances: z.array(balanceSchema) }), "GET", `/accounts/${encodeURIComponent(accountUid)}/balances`, { psu })).balances,
    bookedTransactions: async (accountUid: string, dateFrom: string, psu?: PsuContext) => {
      const page = z.object({ transactions: z.array(bankTransactionSchema), continuation_key: z.string().optional().nullable() });
      const all: BankTransaction[] = [];
      let continuation: string | undefined;
      for (let pages = 0; pages < 100; pages++) {
        const query = new URLSearchParams({ date_from: dateFrom, transaction_status: "BOOK", ...(continuation ? { continuation_key: continuation } : {}) });
        const result = await call(page, "GET", `/accounts/${encodeURIComponent(accountUid)}/transactions?${query}`, { psu });
        all.push(...result.transactions);
        if (!result.continuation_key) return all;
        continuation = result.continuation_key;
      }
      throw new Error("Enable Banking returned more than 100 transaction pages");
    },
  };
}
export type EnableBankingClient = ReturnType<typeof clientFor>;

export function encryptToken(plain: string, connectionId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", bankTokenKey(), iv).setAAD(Buffer.from(connectionId));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}
export function decryptToken(sealed: string, connectionId: string): string {
  if (!sealed.startsWith("v1:")) throw new Error("Unknown bank token format");
  const bytes = Buffer.from(sealed.slice(3), "base64");
  if (bytes.length < 29) throw new Error("Bank token is truncated");
  const decipher = createDecipheriv("aes-256-gcm", bankTokenKey(), bytes.subarray(0, 12)).setAAD(Buffer.from(connectionId));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const opened = decipher.update(bytes.subarray(28));
  try { return Buffer.concat([opened, decipher.final()]).toString("utf8"); }
  catch (cause) { throw new Error("The saved sign-in no longer opens. Connect again.", { cause }); }
}

const BANK_RETURN_PORT = 3443;
export const BANK_REDIRECT_URL = `https://localhost:${BANK_RETURN_PORT}/api/bank/callback`;
const CALLBACK = "/api/bank/callback";
function certificatePaths(dir = dataDir()) {
  return { key: path.join(dir, "localhost-key.pem"), cert: path.join(dir, "localhost.pem") };
}
export function forwardTarget(requestUrl: string, appUrl: string) {
  const url = new URL(requestUrl, "https://localhost");
  return url.pathname === CALLBACK ? new URL(`${CALLBACK}${url.search}`, appUrl).toString() : null;
}
export function startBankReturnListener(appUrl = defaultAppUrl()) {
  const files = certificatePaths();
  if (!existsSync(/*turbopackIgnore: true*/ files.key) || !existsSync(/*turbopackIgnore: true*/ files.cert)) return null;
  const tls = { key: readFileSync(/*turbopackIgnore: true*/ files.key), cert: readFileSync(/*turbopackIgnore: true*/ files.cert) };
  const server = createServer(tls, (request, response) => {
    const target = forwardTarget(request.url ?? "/", appUrl);
    response.writeHead(target ? 303 : 404, target ? { location: target, "cache-control": "no-store" } : {}).end();
  });
  server.on("error", error => logWarn("sync", "bank_return_listener_on_port_is_off", `Bank return listener on port ${BANK_RETURN_PORT} is off:`, error.message));
  server.listen(BANK_RETURN_PORT, "127.0.0.1");
  server.unref();
  return server;
}

export function enableBankingErrorMessage(error: unknown, fallback: string) {
  if (!(error instanceof EnableBankingError)) return fallback;
  if (error.code === "REDIRECT_URI_NOT_ALLOWED") return `Enable Banking rejected the return address. Add ${BANK_REDIRECT_URL} as a Redirect URL in your Enable Banking application, then try again.`;
  if (error.status === 403) return "Enable Banking refused. Your application there is probably not active yet: link one of your accounts to it, then try again.";
  if (error.status === 401) return "Enable Banking rejected the App ID or private key. Check them under Accounts → Connect, then try again.";
  if (error.rateLimited) return "Enable Banking is limiting requests right now. Try again later.";
  if (error.status >= 500) return "Enable Banking or the bank is not responding. Try again later.";
  return error.code ? `${fallback} (Enable Banking said ${error.code}). Try again.` : fallback;
}
export function psuFrom(request: { headers: Pick<Headers, "get"> }): PsuContext {
  return {
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "127.0.0.1",
    userAgent: (request.headers.get("user-agent") ?? "Moneo").slice(0, 500),
  };
}
export function bankAccountNames(aspspName: string, accounts: BankAccount[]) {
  const named = accounts.map(account => {
    const label = account.account_id?.iban ? maskAccountNumber(account.account_id.iban) : account.name || account.product || account.currency;
    return { name: `${aspspName} ${label}`.trim(), currency: account.currency };
  });
  return named.map(({ name, currency }) => Array.from(named.filter(other => other.name === name).length > 1 ? `${name} ${currency}` : name).slice(0, 100).join(""));
}
export function consentValidUntil(maximumSeconds: number | null | undefined, now = Date.now()) {
  return new Date(now + (maximumSeconds ?? 90 * 86_400) * 1000);
}
const sessionsExpireWithTheirConsent = () => undefined;
export async function revokeBankSessions(workspaceId: string) {
  if (!(await enableBankingConfigured()) || !hasDatabase()) return;
  try {
    const { data } = await serviceDb().from("bank_connections").select("id, session_id_encrypted").eq("workspace_id", workspaceId).not("session_id_encrypted", "is", null);
    const client = await enableBankingClient();
    await Promise.allSettled((data ?? []).map(async row => client.deleteSession(decryptToken(row.session_id_encrypted, row.id))));
  } catch { sessionsExpireWithTheirConsent(); }
}

type SyncImport = { id: string; status: string; total_rows: number; new_rows: number; matched_rows: number; review_rows: number; rejected_rows: number; created_at: string; route_accounts: unknown };
const RECENT_IMPORTS_MS = 3 * 86_400_000;
async function importsSince(db: Db, workspaceId: string, since: string) {
  const { data, error } = await db.from("imports").select("id, status, total_rows, new_rows, matched_rows, review_rows, rejected_rows, created_at, route_accounts")
    .eq("workspace_id", workspaceId).gte("created_at", since).order("created_at");
  if (error) throw new Error("Connected banks are unavailable");
  return data as SyncImport[];
}
async function connectionRows(db: Db, workspaceId: string) {
  const recentSince = new Date(Date.now() - RECENT_IMPORTS_MS).toISOString();
  const [{ data, error }, recent] = await Promise.all([db.from("bank_connections")
    .select("id, aspsp_name, aspsp_country, status, valid_until, last_synced_at, sync_started_at, last_error, accounts:bank_connection_accounts(provider_account_uid, account_name, account_id, asks_account_id, currency_code, last_booked_on, last_attempted_at, next_allowed_at, last_error)")
    .eq("workspace_id", workspaceId).in("status", ["active", "expired", "error"]).order("created_at", { ascending: false }), importsSince(db, workspaceId, recentSince)]);
  if (error) throw new Error("Connected banks are unavailable");
  const starts = data.map(connection => connection.sync_started_at).filter((start): start is string => !!start).sort();
  const oldest = starts[0];
  const imports = oldest && Date.parse(oldest) < Date.parse(recentSince) ? await importsSince(db, workspaceId, oldest) : recent;
  const connections = data.map(connection => {
    const fed = new Set(connection.accounts.map(account => account.account_id));
    const started = connection.sync_started_at ? Date.parse(connection.sync_started_at) : Infinity;
    const own = imports.filter(item => Date.parse(item.created_at) >= started && Object.values(jsonObject.safeParse(item.route_accounts).data ?? {}).some(id => fed.has(String(id))));
    const accounts = connection.accounts.map(({ provider_account_uid, account_name, account_id, asks_account_id, currency_code, last_booked_on }) => ({ provider_account_uid, account_name, account_id, asks_account_id, currency_code, last_booked_on }));
    const problem = syncProblems([{ name: connection.aspsp_name, status: connection.status, last_error: connection.last_error, accountsMissing: !connection.accounts.length,
      historyMissing: connection.accounts.some(account => account.last_error && !account.last_booked_on) }])[0] ?? null;
    return { ...connection, accounts, problem, next_sync_at: connection.status === "active" ? nextBackgroundSync(connection.accounts) : null, sync: { running: syncRunning(connection), imports: own.map(item => ({ id: item.id, status: item.status, total_rows: item.total_rows, new_rows: item.new_rows, matched_rows: item.matched_rows, review_rows: item.review_rows, rejected_rows: item.rejected_rows })) } };
  });
  return connections;
}
export async function loadBankConnections(db: Db, workspaceId: string) {
  const [connections, configured, keys] = await Promise.all([connectionRows(db, workspaceId), enableBankingConfigured(), serviceKeyStatus()]);
  return { configured, credentials: keys.enable_banking_app_id, redirectUrl: BANK_REDIRECT_URL, connections };
}
