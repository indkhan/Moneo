import * as fs from "node:fs";
import type { BrowserContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { clientOver, inProcessFetch } from "../lib/db/client";
import { TEST_SESSION_COOKIE, testSession } from "../lib/test-session";

const FILES = ".qa/files";
const database = () => { if (!process.env.DATABASE_URL) throw new Error(needsTestDatabase); return process.env.DATABASE_URL; };

export const adminDb = () => clientOver(inProcessFetch(database(), FILES, { role: "service_role" }));
export const userDb = (userId: string) => clientOver(inProcessFetch(database(), FILES, { role: "authenticated", userId }));

export async function createQaUser(db: Sql, label: string): Promise<string> {
  const id = randomUUID();
  await db`insert into auth.users(id, email, raw_user_meta_data) values(${id}, ${`qa-${id}@example.invalid`}, ${db.json({ qa_test: label })})`;
  return id;
}

export async function signIn(context: Pick<BrowserContext, "addCookies">, userId: string, session = testSession(userId, process.env.CRON_SECRET ?? "")) {
  await context.addCookies([{ name: TEST_SESSION_COOKIE, value: session, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
}

export function storedSessionUser(): string {
  const { cookies } = JSON.parse(fs.readFileSync(e2eStorageStatePath() ?? "", "utf8")) as { cookies: { name: string; value: string }[] };
  return cookies.find(cookie => cookie.name === TEST_SESSION_COOKIE)?.value.split(".")[0] ?? "";
}

export async function ensureAccount(db: Sql, workspace: string) {
  await db`insert into public.accounts(workspace_id,name,type,currency_code) select ${workspace},'Layout checking','checking','EUR'
    where not exists (select 1 from public.accounts where workspace_id=${workspace} and archived_at is null)`;
}

export async function deleteDisposableUser(db: Sql, user: string) {
  await db.begin(async tx => {
    await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
    await tx`select public.reset_workspace()`;
    await tx`delete from public.workspace_settings where workspace_id in (select id from public.workspaces where owner_id = ${user})`;
    await tx`delete from public.categories where workspace_id in (select id from public.workspaces where owner_id = ${user})`;
    await tx`delete from public.workspaces where owner_id = ${user}`;
    await tx`delete from auth.users where id = ${user}`;
  });
}

export const AUGUST_CSV = [
  "date,description,amount",
  "2026-08-01,Salary Acme,2500.00",
  "2026-08-02,AMZN MKTP DE,-42.99",
  "",
].join("\n");

const MOCK_MAPPING = {
  accountName: "Checking",
  currencyCode: "EUR",
  dateColumn: "date",
  descriptionColumn: "description",
  amountColumn: "amount",
  dateFormat: "iso",
  amountSign: "signed",
  numericConvention: "decimal-dot",
} as const;

export function mockInspectResponse(accountName = "Checking") {
  return {
    headers: ["date", "description", "amount"],
    sample: [
      { date: "2026-08-01", description: "Salary Acme", amount: "2500.00" },
      { date: "2026-08-02", description: "AMZN MKTP DE", amount: "-42.99" },
    ],
    mapping: { ...MOCK_MAPPING, accountName },
    preview: {
      accountName,
      currencyCode: "EUR",
      totalRows: 2,
      dateRange: { from: "2026-08-01", to: "2026-08-02" },
      examples: [
        {
          postedOn: "2026-08-01",
          description: "Salary Acme",
          amountMinor: "250000",
          currencyCode: "EUR",
        },
        {
          postedOn: "2026-08-02",
          description: "AMZN MKTP DE",
          amountMinor: "-4299",
          currencyCode: "EUR",
        },
      ],
    },
  };
}

export function mockCompletedImport(
  overrides: Record<string, unknown> = {},
) {
  return {
    id: "import-1",
    filename: "august.csv",
    status: "completed",
    total_rows: 2,
    new_rows: 2,
    matched_rows: 0,
    review_rows: 0,
    rejected_rows: 0,
    error: null,
    created_at: "2026-09-26T00:00:00.000Z",
    ...overrides,
  };
}

export const hasTestDatabase = () => Boolean(process.env.DATABASE_URL);
export const needsTestDatabase = "Needs the test backend: run `npm run setup -- --qa`";

export function e2eStorageStatePath(): string | null {
  const candidate = process.env.E2E_STORAGE_STATE;
  if (candidate && fs.existsSync(candidate)) return candidate;
  const fallback = "e2e/.auth.json";
  return fs.existsSync(fallback) ? fallback : null;
}

export const gatedSkipReason = () => `Skipped, not passed: needs ${[!hasTestDatabase() && "DATABASE_URL in .env.qa", !e2eStorageStatePath() && "e2e/.auth.json (npm run qa:auth)"].filter(Boolean).join(" and ")}. Start with npm run setup -- --qa.`;
