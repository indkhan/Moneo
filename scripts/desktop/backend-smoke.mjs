import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import postgres from "postgres";
import { built, loadBackend, root } from "./backend-load.mjs";

const keep = process.argv.includes("--keep");
const work = mkdtempSync(path.join(os.tmpdir(), "moneo-desktop-smoke-"));
console.log(`Working in ${work}`);
const backend = await loadBackend(work);

async function resources(name, migrations) {
  const dir = path.join(work, name);
  await fs.mkdir(path.join(dir, "migrations"), { recursive: true });
  for (const part of ["backend", "bootstrap"]) await fs.symlink(path.join(built, part), path.join(dir, part), "junction");
  for (const file of migrations) await fs.copyFile(path.join(built, "migrations", file), path.join(dir, "migrations", file));
  return dir;
}

const all = readdirSync(path.join(built, "migrations")).filter(file => file.endsWith(".sql")).sort();
const older = await resources("resources-older", all.slice(0, -1));
const current = await resources("resources", all);
const home = path.join(work, "home");
const progress = step => { if (step.state !== "running") console.log(`  [${step.state}] ${step.label}${step.detail ? `: ${step.detail}` : ""}`); };
const pass = message => console.log(`PASS ${message}`);

async function sql(running, work) {
  const db = postgres(running.env.DATABASE_URL, { max: 1, onnotice: () => {} });
  try { return await work(db); } finally { await db.end(); }
}
const visibleWorkspaces = (db, userId) => db.begin(async tx => {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated" })}, true)`;
  await tx`set local role authenticated`;
  return (await tx`select id from public.workspaces`).map(row => row.id);
});
const ownerOf = async (running, db) => (await db`select id from auth.users where email = ${running.env.MONEO_OWNER_EMAIL}`)[0].id;

async function postmasterPid(home) {
  const text = await fs.readFile(path.join(home, "postgres", "postmaster.pid"), "utf8").catch(() => "");
  return Number(text.split("\n")[0]) || undefined;
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (what, check, ms) => {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
};
const bundleDir = realpathSync.native(path.join(built, "backend"));
const platformKey = { "win32-x64": "win-x64", "darwin-arm64": "mac-arm64", "darwin-x64": "mac-x64", "linux-x64": "linux-x64" }[`${process.platform}-${process.arch}`];
const exeSuffix = process.platform === "win32" ? ".exe" : "";
const output = (file, args) => new Promise((resolve, reject) => {
  const child = spawn(file, args, { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  let text = "";
  child.stdout.on("data", chunk => { text += chunk; });
  child.once("error", reject);
  child.once("exit", () => resolve(text));
});

const real = file => { try { return realpathSync.native(file); } catch { return file; } };
const inBundle = exe => /^postgres(\.exe)?$/i.test(path.basename(exe))
  && real(exe).toLowerCase().startsWith(bundleDir.toLowerCase() + path.sep);
async function bundleProcesses() {
  if (process.platform === "win32") {
    const text = await output("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress"]);
    return JSON.parse(text).map(p => ({ pid: p.ProcessId, ppid: p.ParentProcessId, exe: p.ExecutablePath, args: p.CommandLine ?? "" }))
      .filter(p => inBundle(p.exe));
  }
  const text = await output("ps", ["-axo", "pid=,ppid=,comm=,args="]);
  return text.split("\n").map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, ppid, exe, args]) => ({ pid: Number(pid), ppid: Number(ppid), exe, args })).filter(p => inBundle(p.exe));
}

async function msvcModules(pid) {
  const filter = "$_.ModuleName -match '^(vcruntime140|vcruntime140_1|msvcp140)\\.dll$'";
  const text = await output("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `(Get-Process -Id ${pid}).Modules | Where-Object { ${filter} } | Select-Object ModuleName,FileName | ConvertTo-Json -Compress`]);
  const parsed = text.trim() ? JSON.parse(text) : [];
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function stopAndCheck(running, home) {
  const pid = await postmasterPid(home);
  await running.stop();
  assert.ok(!alive(pid), "postgres is still running after stop");
  await assert.rejects(sql(running, db => db`select 1`), "database still accepts connections after stop");
  pass(`stop ended postgres (${pid}) and closed its port`);
}

let running;
try {
  console.log("\n== First start (older bundle)");
  let started = Date.now();
  running = await backend.startBackend({ resources: older, home }, { onStep: progress });
  console.log(`  ready in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  const config = JSON.parse(await fs.readFile(path.join(home, "config.json"), "utf8"));
  assert.ok(config.bootstrapped && config.secrets.POSTGRES_PASSWORD);
  if (process.platform !== "win32") assert.equal((await fs.stat(path.join(home, "config.json"))).mode & 0o777, 0o600);
  await stopAndCheck(running, home);
  running = undefined;
  await fs.rm(path.join(home, "files"), { recursive: true });
  await fs.mkdir(path.join(home, "storage", "stub", "stub", "imports", "old", "statement.csv"), { recursive: true });
  await fs.writeFile(path.join(home, "storage", "stub", "stub", "imports", "old", "statement.csv", "version"), "kept");

  console.log("\n== Force-quit (child runner killed hard)");
  const runner = spawn(process.execPath, [path.join(root, "scripts", "desktop", "backend-run.mjs"), "--home", home, "--resources", older],
    { stdio: ["ignore", "ignore", "inherit"], windowsHide: true });
  const runnerExit = new Promise(resolve => runner.once("exit", resolve));
  await until("the child backend", () => existsSync(path.join(home, "run", "env.json")), 180_000);
  const oldPostmaster = await postmasterPid(home);
  runner.kill("SIGKILL");
  await runnerExit;
  assert.ok(alive(oldPostmaster), "postgres should outlive a force-quit");
  pass(`force-quit left postgres ${oldPostmaster} running`);

  console.log("\n== Upgrade start after the force-quit (current bundle)");
  started = Date.now();
  running = await backend.startBackend({ resources: current, home }, { onStep: progress });
  console.log(`  ready in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  assert.ok(!alive(oldPostmaster), "the old postmaster is still running");
  const newPostmaster = await postmasterPid(home);
  const processes = await bundleProcesses();
  assert.deepEqual(processes.filter(p => p.ppid === runner.pid), [], "nothing started by the killed runner may survive");
  const dataDir = path.join(home, "postgres").replaceAll("\\", "/").toLowerCase();
  const postmasters = processes.filter(p => /postgres(\.exe)?$/i.test(p.exe) && p.args.replaceAll("\\", "/").toLowerCase().includes(dataDir));
  assert.deepEqual(postmasters.map(p => p.pid), [newPostmaster], `one postmaster for this data folder: ${JSON.stringify(postmasters)}`);
  pass(`after the force-quit: the old postgres ended and one (${newPostmaster}) serves this data folder`);
  assert.equal(await fs.readFile(path.join(home, "files", "imports", "old", "statement.csv"), "utf8"), "kept");
  assert.ok(!existsSync(path.join(home, "storage")));
  pass("files stored by an older Moneo moved to the new folder");

  if (process.platform === "win32") {
    const modules = await msvcModules(newPostmaster);
    assert.ok(modules.some(m => m.ModuleName.toLowerCase() === "vcruntime140.dll"), "postgres did not load vcruntime140.dll");
    for (const m of modules) assert.ok(realpathSync.native(m.FileName).toLowerCase().startsWith(bundleDir.toLowerCase()), `postgres loaded ${m.FileName}, not the app-local copy`);
    pass(`postgres loaded the app-local MSVC runtime: ${modules.map(m => path.relative(bundleDir, realpathSync.native(m.FileName))).join(", ")}`);
  }
  const backups = readdirSync(path.join(home, "backups"));
  assert.equal(backups.filter(name => name.endsWith("pre-upgrade")).length, 1, `pre-upgrade backup: ${backups.join(", ")}`);
  pass(`pending migration triggered backup ${backups[0]}`);

  const [owner, workspace] = await sql(running, async db => {
    const [{ count }] = await db`select count(*)::int as count from supabase_migrations.schema_migrations`;
    assert.equal(count, all.length);
    pass(`${count} of ${all.length} migrations applied`);
    const [role] = await db`select rolsuper, rolbypassrls from pg_roles where rolname = 'postgres'`;
    assert.deepEqual(role, { rolsuper: false, rolbypassrls: true });
    const members = await db`select r.rolname from pg_auth_members m join pg_roles r on r.oid = m.roleid where m.member = 'postgres'::regrole and r.rolname in ('supabase_auth_admin', 'supabase_storage_admin')`;
    assert.equal(members.length, 0, "postgres must not keep the owner roles after migrations");
    pass("postgres is NOSUPERUSER BYPASSRLS like the image, without the migration-time owner roles");
    const [crypto] = await db`select encode(extensions.digest('moneo', 'sha256'), 'hex') as digest, length(extensions.gen_random_bytes(16)) as random, extensions.crypt('pw', extensions.gen_salt('bf')) like '$2a$%' as bcrypt`;
    assert.equal(crypto.digest, createHash("sha256").update("moneo").digest("hex"));
    assert.equal(crypto.random, 16);
    assert.equal(crypto.bcrypt, true);
    const [trgm] = await db`select extensions.similarity('Müllerstraße', 'Muellerstrasse') as similarity, extensions.show_trgm('Straße') as trigrams, 'Café Zürich' operator(extensions.%) 'Cafe Zurich' as fuzzy`;
    assert.ok(trgm.similarity > 0 && trgm.similarity < 1);
    pass(`pgcrypto (sha256 ${crypto.digest.slice(0, 12)}…, bcrypt) and pg_trgm (similarity ${trgm.similarity.toFixed(3)}, trigrams of 'Straße' ${JSON.stringify(trgm.trigrams)}, % ${trgm.fuzzy})`);
    const owner = await ownerOf(running, db);
    const [workspace, ...others] = await visibleWorkspaces(db, owner);
    assert.ok(workspace && !others.length, "the owner has exactly one workspace");
    assert.deepEqual(await visibleWorkspaces(db, "00000000-0000-4000-8000-000000000000"), []);
    pass(`the owner sees workspace ${workspace}, a stranger sees none (row-level security)`);
    return [owner, workspace];
  });

  const folder = await backend.backup({ resources: current, home }, "smoke");
  const manifest = JSON.parse(await fs.readFile(path.join(folder, "manifest.json"), "utf8"));
  assert.equal(manifest.automatic, false);
  pass(`backup ${path.basename(folder)} (${((await fs.stat(path.join(folder, "database.dump"))).size / 1024).toFixed(0)} KB dump)`);
  await stopAndCheck(running, home);
  running = undefined;

  console.log("\n== Restore into a fresh home");
  const restored = path.join(work, "home-restored");
  await backend.restore({ resources: current, home: restored }, folder);
  running = await backend.startBackend({ resources: current, home: restored }, { onStep: progress });
  await sql(running, async db => {
    assert.equal(await ownerOf(running, db), owner);
    assert.deepEqual(await visibleWorkspaces(db, owner), [workspace]);
  });
  assert.equal(await fs.readFile(path.join(restored, "files", "imports", "old", "statement.csv"), "utf8"), "kept");
  assert.equal(readdirSync(path.join(restored, "backups")).length, 0, "an upgrade-free restore needs no automatic backup");
  pass("restored home: same owner, same workspace, same file");

  await sql(running, db => db`insert into supabase_migrations.schema_migrations (version, name) values ('299901010001', 'from_the_future')`);
  await stopAndCheck(running, restored);
  running = undefined;
  await assert.rejects(backend.startBackend({ resources: current, home: restored }), /newer Moneo/);
  assert.equal(await postmasterPid(restored), undefined, "postgres must be stopped after a refused start");
  pass("a database with a newer migration is refused and postgres is stopped again");

  console.log("\nAll backend smoke checks passed.");
} finally {
  if (running) await running.stop().catch(error => console.error(`stop: ${error.message}`));
  for (const dir of [home, path.join(work, "home-restored")]) {
    if (await postmasterPid(dir) && alive(await postmasterPid(dir)))
      await output(path.join(built, "backend", platformKey, "postgres", "bin", `pg_ctl${exeSuffix}`), ["stop", "-D", path.join(dir, "postgres"), "-m", "fast", "-w"]);
  }
  if (!keep) await fs.rm(work, { recursive: true, force: true }).catch(error => console.error(`Could not remove ${work}: ${error.message}`));
}
