import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { expect, it } from "vitest";
import { buildReadyCard } from "@/lib/ai/customize-tools";
import type { Database } from "@/lib/database";
import { AI_DATA_SCOPES } from "@/lib/workspace-settings";
import { READY_CARD_IDS } from "./ready-cards";

const enabled = process.env.RUN_CUSTOMIZE_DB_TESTS === "1";

it.skipIf(!enabled)("builds every ready-made card from the owner's own data", { timeout: 60_000 }, async () => {
  process.loadEnvFile(".env.qa");
  const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} }), user = randomUUID();
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url"), now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user, role: "authenticated", aud: "authenticated", iat: now, exp: now + 300 })}`;
  const token = `${unsigned}.${createHmac("sha256", process.env.JWT_SECRET!).update(unsigned).digest("base64url")}`;
  const supabase = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
  await sql`insert into auth.users(id,email) values(${user},${`qa-${user}@example.invalid`})`;
  const [workspace] = await sql<{ id: string }[]>`select id from public.workspaces where owner_id=${user}`;
  if (!workspace) throw new Error("The test user has no workspace");
  const { id } = workspace;
  try {
    const [account] = await sql<{ id: string }[]>`insert into public.accounts(workspace_id,name,type,currency_code) values(${id},'Main','checking','EUR') returning id`;
    const [category] = await sql<{ id: string }[]>`insert into public.categories(workspace_id,name) values(${id},'Test groceries') returning id`;
    const [merchant] = await sql<{ id: string }[]>`insert into public.merchants(workspace_id,name,normalized_name) values(${id},'Test market','test market') returning id`;
    await sql`insert into public.balance_snapshots(workspace_id,account_id,amount_minor,currency_code,as_of,provenance,actor_id) values(${id},${account!.id},125000,'EUR',now(),'manual',${user})`;
    await sql`insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code,category_id,merchant_id) values(${id},${account!.id},current_date,'Test market',-4200,'EUR',${category!.id},${merchant!.id})`;
    await sql`insert into public.financial_assumptions(workspace_id,account_id,kind,name,amount_minor,currency_code,cadence,starts_on,source,confirmed) values(${id},${account!.id},'bill','Test rent',-98000,'EUR','monthly',current_date + 3,'manual',true)`;
    const context = { supabase, workspace: { id, owner_id: user, display_currency: "EUR", locale: "en-IE", timezone: "Europe/Berlin" }, settings: { ai_data_scopes: AI_DATA_SCOPES, timezone: "Europe/Berlin" } } as unknown as Parameters<typeof buildReadyCard>[0];
    const built = await Promise.all(READY_CARD_IDS.map(async card => [card, await buildReadyCard(context, card)] as const));
    expect(built.flatMap(([card, result]) => "errors" in result ? [[card, result.errors]] : [])).toEqual([]);
    const { count } = await supabase.from("artifact_cards").select("id", { count: "exact", head: true }).eq("workspace_id", id);
    expect(count).toBe(READY_CARD_IDS.length);
  } finally {
    await sql`set session_replication_role = replica`;
    for (const { table_name: table } of await sql<{ table_name: string }[]>`select c.table_name from information_schema.columns c join information_schema.tables t using (table_schema, table_name) where c.table_schema='public' and c.column_name='workspace_id' and t.table_type='BASE TABLE'`) await sql.unsafe(`delete from public."${table}" where workspace_id = $1`, [id]);
    await sql`delete from public.workspaces where id=${id}`;
    await sql`set session_replication_role = default`;
    await sql`delete from auth.users where id=${user}`;
    await sql.end();
  }
});
