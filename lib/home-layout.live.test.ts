import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Database } from "@/lib/database";
import { homeLayout } from "@/lib/finance/dashboard";

const enabled = process.env.RUN_HOME_LAYOUT_DB_TESTS === "1";
let db: ReturnType<typeof postgres>;
const users: string[] = [];

beforeAll(() => {
  if (!enabled) return;
  process.loadEnvFile(".env.qa");
  db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
});
afterAll(async () => {
  if (!db) return;
  const workspaces = await db<{ id: string }[]>`select id from public.workspaces where owner_id = any(${users})`;
  for (const { id } of workspaces) for (const table of ["artifacts", "dashboard_layouts", "categories", "workspace_settings"]) await db.unsafe(`delete from public.${table} where workspace_id = $1`, [id]);
  await db`delete from public.workspaces where owner_id = any(${users})`;
  await db`delete from auth.users where id = any(${users})`;
  await db.end();
});

function ownerClient(user: string) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user, role: "authenticated", aud: "authenticated", iat: now, exp: now + 300 })}`;
  const token = `${unsigned}.${createHmac("sha256", process.env.JWT_SECRET!).update(unsigned).digest("base64url")}`;
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
}

async function owner() {
  const user = randomUUID();
  users.push(user);
  await db`insert into auth.users(id,email) values(${user},${`qa-${user}@example.invalid`})`;
  const [{ id }] = await db<{ id: string }[]>`select id from public.workspaces where owner_id=${user}`;
  const [{ id: artifact }] = await db<{ id: string }[]>`insert into public.artifacts(workspace_id,title) values(${id},'Layout QA') returning id`;
  return { user, workspace: id, artifact };
}

async function card(workspace: string, artifact: string, { published = null as number | null, deleted = false, versions = [] as [number, number][] } = {}) {
  const [{ id }] = await db<{ id: string }[]>`insert into public.artifact_cards(workspace_id,artifact_id,title,deleted_at) values(${workspace},${artifact},'Card',${deleted ? new Date() : null}) returning id`;
  for (const [index, [w, h]] of versions.entries()) await db`insert into public.artifact_card_versions(workspace_id,card_id,version,title,kind,source,compiled,prompt,suggested_w,suggested_h)
    values(${workspace},${id},${index + 1},'Card','code','x','x','x',${w},${h})`;
  if (published) await db`update public.artifact_cards set published_version=${published} where id=${id}`;
  return `card:${id}`;
}

const layoutOf = async (workspace: string) => (await db<{ items: string[]; cells: Record<string, unknown>; version: number }[]>`select items, cells, version from public.dashboard_layouts where workspace_id=${workspace}`)[0];

it.skipIf(!enabled)("publishes a card and places it on Home in one step, applying a version's size only when the AI changed it", { timeout: 30_000 }, async () => {
  const { user, workspace, artifact } = await owner();
  const client = ownerClient(user);
  const key = await card(workspace, artifact, { versions: [[6, 4], [6, 4], [8, 3]] });
  const id = key.slice("card:".length);
  await db`insert into public.dashboard_layouts(workspace_id,items) values(${workspace},${["overview", "accounts"]})`;
  const publish = (version: number, expected?: number) => client.rpc("publish_home_card", { p_card_id: id, p_target_version: version, ...expected && { p_expected_published: expected } });
  const published = async () => (await db<{ published_version: number | null }[]>`select published_version from public.artifact_cards where id=${id}`)[0]?.published_version;

  expect((await publish(1)).error).toBeNull();
  expect(await layoutOf(workspace)).toMatchObject({ items: ["overview", key, "accounts"], cells: { [key]: { w: 6, h: 4 } } });

  await db`update public.dashboard_layouts set cells=jsonb_build_object(${key}::text,'{"w":10,"h":6}'::jsonb), version=version+1 where workspace_id=${workspace}`;
  expect((await publish(1, 1)).error).toBeNull();
  expect((await layoutOf(workspace))?.cells).toEqual({ [key]: { w: 10, h: 6 } });
  expect((await publish(2, 1)).error).toBeNull();
  expect((await layoutOf(workspace))?.cells).toEqual({ [key]: { w: 10, h: 6 } });
  expect((await publish(3, 2)).error).toBeNull();
  expect((await layoutOf(workspace))?.cells).toEqual({ [key]: { w: 8, h: 3 } });
  expect((await publish(1, 3)).error).toBeNull();
  expect((await layoutOf(workspace))?.cells).toEqual({ [key]: { w: 6, h: 4 } });

  const stale = await layoutOf(workspace);
  expect((await publish(2, 3)).error?.message).toMatch(/changed in another tab/);
  expect(await published()).toBe(1);
  expect(await layoutOf(workspace)).toEqual(stale);

  expect((await client.rpc("unpublish_home_card", { p_card_id: id })).error).toBeNull();
  expect(await published()).toBeNull();
  expect(await layoutOf(workspace)).toMatchObject({ items: ["overview", "accounts"], cells: {} });

  const full = Array.from({ length: 50 }, () => `card:${randomUUID()}`);
  await db`update public.dashboard_layouts set items=${full} where workspace_id=${workspace}`;
  expect((await publish(1)).error?.message).toMatch(/Home is full/);
  expect(await published()).toBeNull();
  expect((await layoutOf(workspace))?.items).toEqual(full);

  const stranger = randomUUID();
  users.push(stranger);
  await db`insert into auth.users(id,email) values(${stranger},${`qa-${stranger}@example.invalid`})`;
  expect((await ownerClient(stranger).rpc("publish_home_card", { p_card_id: id, p_target_version: 1 })).error?.message).toMatch(/Card not found/);
});

it.skipIf(!enabled)("keeps the owner's card customizations with the layout, rejects a malformed column and drops a card's customizations when it leaves Home", { timeout: 30_000 }, async () => {
  const { user, workspace, artifact } = await owner();
  const client = ownerClient(user);
  const key = await card(workspace, artifact, { versions: [[6, 4]] });
  const id = key.slice("card:".length);
  await db`insert into public.dashboard_layouts(workspace_id,items) values(${workspace},${["overview"]})`;
  expect((await client.rpc("publish_home_card", { p_card_id: id, p_target_version: 1 })).error).toBeNull();
  const custom = { [key]: { parts: { chart: "pin", rows: "hide" }, chart: "bar", accent: "violet" } };
  expect((await client.from("dashboard_layouts").update({ custom }).eq("workspace_id", workspace)).error).toBeNull();
  const { data } = await client.from("dashboard_layouts").select("items, cells, custom, version").eq("workspace_id", workspace).single();
  expect(homeLayout(data)?.custom).toEqual(custom);
  expect((await client.from("dashboard_layouts").update({ custom: [] }).eq("workspace_id", workspace)).error?.code).toBe("23514");

  expect((await client.rpc("unpublish_home_card", { p_card_id: id })).error).toBeNull();
  expect((await db<{ custom: unknown }[]>`select custom from public.dashboard_layouts where workspace_id=${workspace}`)[0]?.custom).toEqual({});
});
