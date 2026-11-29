import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Database } from "@/lib/database";
import { BUILTIN_WIDGETS, builtinCells, isBuiltinWidget } from "@/lib/finance/dashboard";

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

async function card(workspace: string, artifact: string, size: string, { published = null as number | null, deleted = false, versions = [] as [number, number][] } = {}) {
  const [{ id }] = await db<{ id: string }[]>`insert into public.artifact_cards(workspace_id,artifact_id,title,size,deleted_at) values(${workspace},${artifact},'Card',${size},${deleted ? new Date() : null}) returning id`;
  for (const [index, [w, h]] of versions.entries()) await db`insert into public.artifact_card_versions(workspace_id,card_id,version,title,kind,source,compiled,prompt,suggested_w,suggested_h)
    values(${workspace},${id},${index + 1},'Card','code','x','x','x',${w},${h})`;
  if (published) await db`update public.artifact_cards set published_version=${published} where id=${id}`;
  return `card:${id}`;
}

const layoutOf = async (workspace: string) => (await db<{ items: string[]; cells: Record<string, unknown>; version: number }[]>`select items, cells, version from public.dashboard_layouts where workspace_id=${workspace}`)[0];

it.skipIf(!enabled)("backfills cells from old layouts: saved order and widths kept, hidden widths and malformed entries dropped, published cards sized from their letter", { timeout: 30_000 }, async () => {
  const { workspace, artifact } = await owner();
  expect((await db`select public.legacy_home_cells(${workspace}) as cells`)[0]?.cells).toBeNull();

  const onHome = await card(workspace, artifact, "L", { published: 1, versions: [[1, 1]] });
  const missing = await card(workspace, artifact, "S", { published: 1, versions: [[1, 1]] });
  const draft = await card(workspace, artifact, "M", { versions: [[1, 1]] });
  const gone = await card(workspace, artifact, "XL", { published: 1, deleted: true, versions: [[1, 1]] });
  await db`insert into public.dashboard_layouts(workspace_id,items,sizes) values(${workspace},${["overview", onHome, "accounts", "goals", "recent", gone, "tool:old"]},
    ${db.json({ overview: "XL", accounts: "XXL", goals: 7, budgets: "L" })})`;
  const [{ cells }] = await db<{ cells: Record<string, unknown> }[]>`select public.legacy_home_cells(${workspace}) as cells`;
  expect(cells).toEqual({ overview: { w: 12, h: builtinCells("overview").h }, recent: builtinCells("recent"), [onHome]: { w: 8, h: 5 }, [missing]: { w: 4, h: 5 } });
  expect(cells).not.toHaveProperty(draft);

  const everyBuiltin = Object.keys(BUILTIN_WIDGETS).filter(isBuiltinWidget);
  await db`update public.dashboard_layouts set items=${everyBuiltin}, sizes='{}' where workspace_id=${workspace}`;
  const [{ cells: defaults }] = await db<{ cells: Record<string, unknown> }[]>`select public.legacy_home_cells(${workspace}) as cells`;
  expect(defaults).toMatchObject(Object.fromEntries(everyBuiltin.map(key => [key, builtinCells(key)])));
});

it.skipIf(!enabled)("publishes a card and places it on Home in one step, applying a version's size only when the AI changed it", { timeout: 30_000 }, async () => {
  const { user, workspace, artifact } = await owner();
  const client = ownerClient(user);
  const key = await card(workspace, artifact, "M", { versions: [[6, 4], [6, 4], [8, 3]] });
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
