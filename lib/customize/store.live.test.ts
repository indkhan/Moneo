import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { STOCK } from "./document";
import { changeStored, listVersions, readStored, restoreVersion, undoStored } from "./store";

const enabled = process.env.RUN_CUSTOMIZE_DB_TESTS === "1";

const signedIn = (user: string) => {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url"), now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user, role: "authenticated", aud: "authenticated", iat: now, exp: now + 300 })}`;
  const token = `${unsigned}.${createHmac("sha256", process.env.JWT_SECRET!).update(unsigned).digest("base64url")}`;
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
};

it.skipIf(!enabled)("saves, undoes and restores one owner's customization, and keeps it from anyone else", { timeout: 30_000 }, async () => {
  process.loadEnvFile(".env.qa");
  const sql = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  const owner = randomUUID(), stranger = randomUUID(), db = signedIn(owner);
  try {
    for (const user of [owner, stranger]) {
      await sql`insert into auth.users(id,email) values(${user},${`qa-${user}@example.invalid`})`;
      await sql`insert into public.workspace_settings(workspace_id,timezone,theme) select id, 'Europe/Berlin', 'system' from public.workspaces where owner_id = ${user}`;
    }
    expect((await readStored(db)).document).toEqual(STOCK);

    await changeStored(db, [{ op: "look", set: { accent: "#2563eb" } }], "owner");
    const [one, other] = await Promise.all([changeStored(db, [{ op: "hide", page: "spending", section: "pace" }], "owner"), changeStored(db, [{ op: "nav", hide: ["inbox"] }], "ai")]);
    expect([one.errors, other.errors]).toEqual([[], []]);
    const both = (await readStored(db)).document;
    expect(both).toMatchObject({ look: { accent: "#2563eb" }, nav: { hidden: ["inbox"] }, pages: { spending: { hidden: ["pace"] } } });

    await changeStored(db, [{ op: "reset", what: "all" }], "owner");
    expect((await readStored(db)).document).toEqual(STOCK);
    await undoStored(db, "owner");
    expect((await readStored(db)).document).toEqual(both);

    await restoreVersion(db, 1, "owner");
    expect((await readStored(db)).document).toEqual({ ...STOCK, look: { accent: "#2563eb" } });
    expect((await listVersions(db)).map(version => version.version)).toEqual([6, 5, 4, 3, 2, 1]);

    expect((await readStored(signedIn(stranger))).document).toEqual(STOCK);
    expect(await listVersions(signedIn(stranger))).toEqual([]);

    await changeStored(db, [{ op: "look", set: { appearance: "dark" } }], "ai");
    await sql`update public.workspace_settings set theme = 'light' where workspace_id = (select id from public.workspaces where owner_id = ${owner})`;
    expect((await readStored(db)).document.look).toEqual({ accent: "#2563eb" });
  } finally {
    for (const user of [owner, stranger]) {
      for (const table of ["categories", "workspace_settings"]) await sql.unsafe(`delete from public.${table} where workspace_id in (select id from public.workspaces where owner_id = $1)`, [user]);
      await sql`delete from public.workspaces where owner_id=${user}`;
      await sql`delete from auth.users where id=${user}`;
    }
    await sql.end();
  }
});
