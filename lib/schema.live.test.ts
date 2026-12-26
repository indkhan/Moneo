import postgres from "postgres";
import { afterAll, beforeAll, expect, it } from "vitest";
import { minorDigits } from "@/lib/finance/fx";

const live = process.env.RUN_SCHEMA_DB_TESTS === "1";
let db: ReturnType<typeof postgres>;

beforeAll(() => {
  if (!live) return;
  process.loadEnvFile(".env.qa");
  db = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
});
afterAll(async () => { await db?.end(); });

it.skipIf(!live)("the database and the app agree on every currency's minor units", async () => {
  const codes = [...new Set([...Intl.supportedValuesOf("currency"), "ZZZ"])];
  const rows = await db<{ code: string; digits: number | null }[]>`select code, public.currency_minor_digits(code) as digits from unnest(${codes}::text[]) as code`;
  const inApp = (code: string) => { try { return minorDigits(code); } catch { return null; } };
  expect(rows.filter(row => row.digits !== null).length).toBeGreaterThan(150);
  expect(Object.fromEntries(rows.map(row => [row.code, row.digits]))).toEqual(Object.fromEntries(codes.map(code => [code, inApp(code)])));
});

it.skipIf(!live)("no database function reports a conflict as a serialization failure", async () => {
  const rows = await db<{ name: string }[]>`
    select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosrc ~* 'errcode\\s*=\\s*''40001'''`;
  expect(rows.map(row => row.name)).toEqual([]);
});
