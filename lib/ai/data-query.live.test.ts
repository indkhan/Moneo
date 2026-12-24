import { randomUUID } from "node:crypto";
import { ownerDb } from "@/lib/service-db";
import postgres from "postgres";
import { expect, it } from "vitest";
import { AI_DATA_SCOPES } from "@/lib/settings";
import { DATA_QUERY_TABLES, DataQueryError, runDataQuery } from "./data-query";

const enabled = process.env.RUN_DATA_QUERY_DB_TESTS === "1";

it.skipIf(!enabled)("describes exactly the tables and columns the moneo_query views expose", async () => {
  process.loadEnvFile(".env.qa");
  const db = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    const rows = await db<{ table_name: string; column_name: string }[]>`select table_name, column_name from information_schema.columns
      where table_schema = 'moneo_query' order by table_name, ordinal_position`;
    const views: Record<string, string[]> = {};
    for (const row of rows) (views[row.table_name] ??= []).push(row.column_name);
    expect(views).toEqual(Object.fromEntries(Object.entries(DATA_QUERY_TABLES).map(([name, table]) => [name, Object.keys(table.columns)])));
  } finally { await db.end(); }
});

it.skipIf(!enabled)("runs as the signed-in owner through PostgREST and stops slow queries", { timeout: 30_000 }, async () => {
  process.loadEnvFile(".env.qa");
  const db = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const user = randomUUID();
  const supabase = ownerDb(user);
  let workspace: string | undefined;
  try {
    await db`insert into auth.users(id,email) values(${user},${`qa-${user}@example.invalid`})`;
    [{ id: workspace }] = await db<{ id: string }[]>`select id from public.workspaces where owner_id=${user}`;
    await db`insert into public.accounts(workspace_id,name,currency_code) values(${workspace},'Synthetic data query','EUR')`;
    expect(await runDataQuery(supabase, "select name, 9007199254740993::bigint as amount_minor from accounts", AI_DATA_SCOPES))
      .toMatchObject({ rows: [{ name: "Synthetic data query", amount_minor: "9007199254740993" }] });
    const started = Date.now();
    await expect(runDataQuery(supabase, "select pg_sleep(8)", AI_DATA_SCOPES)).rejects.toThrow(DataQueryError);
    expect(Date.now() - started).toBeLessThan(7_500);
  } finally {
    if (workspace) for (const table of ["accounts", "categories", "workspace_settings"]) await db.unsafe(`delete from public.${table} where workspace_id = $1`, [workspace]);
    await db`delete from public.workspaces where owner_id=${user}`;
    await db`delete from auth.users where id=${user}`;
    await db.end();
  }
});
