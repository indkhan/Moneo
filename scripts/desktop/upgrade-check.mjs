import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { migrationFiles } from "../../supabase/pending.mjs";
import { built, loadBackend, root } from "./backend-load.mjs";
import { check, summary, tempHome } from "./harness.mjs";

const RELEASED = { "0.1.6": "202611150001", "0.7.0": "202612240006", "0.7.1": "202612250001" };
const migrations = path.join(root, "supabase", "migrations"), history = path.join(migrations, "history");
const { backup, initCluster, layout, restore, startBackend } = await loadBackend(tempHome("upgrade-code"));
const homes = [];
const scratch = label => { const home = tempHome(`upgrade-${label}`); homes.push(home); return home; };
const resourcesWith = (label, fill) => {
  const resources = scratch(`resources-${label}`);
  for (const part of ["backend", "bootstrap"]) symlinkSync(path.join(built, part), path.join(resources, part), "junction");
  mkdirSync(path.join(resources, "migrations"));
  fill(path.join(resources, "migrations"));
  return resources;
};

async function withBackend(resources, home, work) {
  const backend = await startBackend({ resources, home });
  const db = postgres(backend.env.DATABASE_URL, { max: 1, onnotice: () => {} });
  try { return await work(db, new URL(backend.env.DATABASE_URL)); }
  finally { await db.end(); await backend.stop(); }
}

const withoutLayout = sql => sql.replace(/^( *CONSTRAINT .*)$/gm, line => line.replace(/[()]/g, "")).replace(/'(?:[^']|'')*'|--[^\n]*|\s+/g, part => part.startsWith("'") ? part : "");
const schemaOf = (home, url) => withoutLayout( execFileSync(path.join(layout({ resources: current, home }).pgBin, `pg_dump${process.platform === "win32" ? ".exe" : ""}`),
  ["-h", url.hostname, "-p", url.port, "-U", "supabase_admin", "-d", "postgres", "--schema-only", "--schema=public", "--schema=moneo_query"],
  { env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) }, encoding: "utf8", maxBuffer: 64 << 20 }).replaceAll("\r\n", "\n").replace(/^\\(un)?restrict .*$/gm, ""));

async function releasedHome(version, schemaVersion) {
  const home = scratch(version), config = path.join(home, "config.json");
  const resources = resourcesWith(version, folder => {
    for (const { file, version: step } of migrationFiles(history)) if (step <= schemaVersion) cpSync(path.join(history, file), path.join(folder, file));
  });
  const secrets = { POSTGRES_PASSWORD: "upgrade-check", BANK_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"), CRON_SECRET: "upgrade-check", MONEO_OWNER_EMAIL: "owner@moneo.local" };
  writeFileSync(config, JSON.stringify({ version: 1, secrets, ports: { db: 0 }, bootstrapped: false }));
  const { pgBin, data, logs } = layout({ resources, home });
  await initCluster({ bin: pgBin, data, logs, port: 0, password: secrets.POSTGRES_PASSWORD }, home, 16);
  await withBackend(resources, home, async db => {
    await db`insert into public.accounts (workspace_id, name, currency_code) select id, 'Before the update', 'EUR' from public.workspaces`;
    await db`insert into public.transactions (workspace_id, account_id, posted_on, description, amount_minor, currency_code) select workspace_id, id, '2026-11-01', 'Rent', -9007199254740993, 'EUR' from public.accounts`;
  });
  return home;
}

const kept = async db => (await db`select a.name, t.amount_minor::text from public.accounts a join public.transactions t on t.account_id = a.id`).map(row => `${row.name} ${row.amount_minor}`).join() === "Before the update -9007199254740993";
const current = resourcesWith("current", folder => cpSync(migrations, folder, { recursive: true }));

try {
  const freshHome = scratch("fresh");
  const [fresh, ...upgraded] = await Promise.all([
    withBackend(current, freshHome, async (_, url) => schemaOf(freshHome, url)),
    ...Object.entries(RELEASED).map(async ([version, schemaVersion]) => {
      const home = await releasedHome(version, schemaVersion);
      const saved = await backup({ resources: current, home }, "upgrade-check");
      const updated = await withBackend(current, home, async (db, url) => ({ kept: await kept(db), schema: schemaOf(home, url) }));
      await restore({ resources: current, home }, saved);
      const restored = await withBackend(current, home, async (db, url) => ({ kept: await kept(db), schema: schemaOf(home, url) }));
      return { version, updated, restored };
    }),
  ]);
  for (const { version, updated, restored } of upgraded) for (const [how, result] of [["updates", updated], ["backup restores", restored]]) {
    let at = 0;
    while (at < fresh.length && fresh[at] === result.schema[at]) at++;
    const same = result.schema === fresh, near = text => text.slice(Math.max(0, at - 80), at + 80);
    check(`a ${version} ${how}, keeps its data and ends with the schema of a new database`, result.kept && same,
      `data ${result.kept ? "kept" : "LOST"}, schema ${same ? "same" : `differs\n  new:     ${near(fresh)}\n  updated: ${near(result.schema)}`}`);
  }
} catch (error) {
  for (const home of homes) { const log = path.join(home, "logs", "backend.log"); if (existsSync(log)) console.log(`--- ${home}\n${readFileSync(log, "utf8").slice(-1500)}`); }
  check("upgrade check", false, error.stack);
} finally {
  for (const home of homes) rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit(summary() ? 1 : 0);
