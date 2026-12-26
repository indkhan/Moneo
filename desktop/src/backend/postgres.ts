import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, writeSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { copyFolder, exe, isAlive, isInside, mentions, mustRun, processInfo, runProgram } from "./processes";

export type Cluster = { bin: string; data: string; logs: string; port: number; password: string };

const program = (cluster: Pick<Cluster, "bin">, name: string) => path.join(cluster.bin, `${name}${exe}`);

const HBA_SCRAM = "# Moneo Desktop: password logins over TCP from this computer only; no Unix sockets.\n"
  + "# TYPE  DATABASE  USER  ADDRESS       METHOD\nhost    all       all   127.0.0.1/32  scram-sha-256\n";

export const isInitialized = (data: string) => existsSync(path.join(data, "PG_VERSION"));

export async function bundledMajor(bin: string) {
  const output = await mustRun(program({ bin }, "postgres"), ["--version"], { waitForClose: true });
  const major = output.match(/PostgreSQL\)\s+(\d+)/)?.[1];
  if (!major) throw new Error(`Could not read the bundled PostgreSQL version from "${output.trim()}"`);
  return major;
}

export async function checkMajor(cluster: Cluster, bundledVersion: string) {
  const data = (await fs.readFile(path.join(cluster.data, "PG_VERSION"), "utf8")).trim();
  const bundled = bundledVersion.split(".")[0];
  if (data !== bundled) throw new Error(`The database was created by PostgreSQL ${data}, but this Moneo bundles PostgreSQL ${bundled}. Install the matching Moneo version or restore a backup.`);
}

export async function initCluster(cluster: Cluster, home: string) {
  await fs.mkdir(path.dirname(cluster.data), { recursive: true });
  const pwfile = path.join(home, `.initdb-${process.pid}`);
  await fs.writeFile(pwfile, cluster.password, { mode: 0o600 });
  try {
    const locales = process.platform === "win32" ? ["en-US"] : ["en_US.UTF-8", "C.UTF-8", "C"];
    let failure = "";
    for (const locale of locales) {
      await fs.rm(cluster.data, { recursive: true, force: true });
      const result = await runProgram(program(cluster, "initdb"), ["-D", cluster.data, "-U", "supabase_admin", `--pwfile=${pwfile}`,
        "--auth=scram-sha-256", "-E", "UTF8", "--wal-segsize=1", "--locale-provider=icu", "--icu-locale=en-US", `--locale=${locale}`], { timeoutMs: 180_000 });
      if (result.code === 0) { failure = ""; break; }
      failure = result.output;
    }
    if (failure) throw new Error(`initdb failed:\n${failure.trim()}`);
  } finally {
    await fs.rm(pwfile, { force: true });
  }
  await fs.writeFile(path.join(cluster.data, "pg_hba.conf"), HBA_SCRAM);
  const conf = path.join(cluster.data, "postgresql.conf");
  await fs.appendFile(conf, "\n# Moneo Desktop settings, rewritten at every start.\ninclude 'moneo.conf'\n");
}

const LOGIN_ROLES = ["supabase_admin", "postgres"];
const sqlText = (text: string) => `'${text.replaceAll("'", "''")}'`;

export const EMPTY_META = "moneo-folders.json";
export const EMPTY_CATALOG = "catalog-cache.json";
type EmptyMeta = { folders: string[]; schemaVersion: string | null };

export async function copyEmptyCluster(cluster: Cluster, empty: string, log: (line: string) => void, catalogDest?: string): Promise<{ schemaVersion: string | null } | null> {
  if (process.platform !== "win32" || !existsSync(path.join(empty, "PG_VERSION"))) return null;
  const partial = `${cluster.data}.partial`;
  try {
    await Promise.all([cluster.data, partial].map(folder => fs.rm(folder, { recursive: true, force: true })));
    await copyFolder(empty, partial, 32);
    const parsed = JSON.parse(await fs.readFile(path.join(partial, EMPTY_META), "utf8")) as EmptyMeta | string[];
    const meta: EmptyMeta = Array.isArray(parsed) ? { folders: parsed, schemaVersion: null } : parsed;
    await Promise.all(meta.folders.map(folder => fs.mkdir(path.join(partial, folder), { recursive: true })));
    await fs.rm(path.join(partial, EMPTY_META));
    const catalogFile = path.join(partial, EMPTY_CATALOG);
    if (existsSync(catalogFile)) {
      if (catalogDest) await fs.rename(catalogFile, catalogDest).catch(() => fs.rm(catalogFile, { force: true }));
      else await fs.rm(catalogFile, { force: true });
    }
    const user = os.userInfo().username.replaceAll("\"", "\"\"");
    await Promise.all([
      fs.writeFile(path.join(partial, "pg_hba.conf"), "host all supabase_admin 127.0.0.1/32 sspi map=moneo_init include_realm=0\n"),
      fs.writeFile(path.join(partial, "pg_ident.conf"), `moneo_init "${user}" supabase_admin\n`),
    ]);
    await fs.rename(partial, cluster.data);
    return { schemaVersion: meta.schemaVersion };
  } catch (error) {
    log(`Copying the empty database failed; creating one instead: ${(error as Error).message}`);
    await fs.rm(partial, { recursive: true, force: true }).catch(() => {});
    return null;
  }
}

export async function initializeCopiedCluster(cluster: Cluster, ownerEmail: string, ownerId?: string): Promise<string | undefined> {
  const readyMarker = "MONEO_PASSWORDS_SET";
  const mask = (text: string) => text.replaceAll(cluster.password, "***").trim();
  const idExpr = ownerId ? `${sqlText(ownerId)}::uuid` : "gen_random_uuid()";
  const setupSql = [
    ...LOGIN_ROLES.map(role => `alter role ${role} with password ${sqlText(cluster.password)};`),
    `insert into auth.users (id, aud, role, email) select ${idExpr}, 'authenticated', 'authenticated', ${sqlText(ownerEmail)} where not exists (select 1 from auth.users where email = ${sqlText(ownerEmail)});`,
    `select 'MONEO_OWNER_ID:' || id from auth.users where email = ${sqlText(ownerEmail)} limit 1;`,
    `\\echo ${readyMarker}`,
    "",
  ].join("\n");
  try {
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(program(cluster, "psql"), ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A", "--no-psqlrc"],
        { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      let output = "", restored = false, settled = false;
      const done = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error); else resolve(output);
      };
      const timer = setTimeout(() => { child.kill(); done(new Error(`psql timed out while initializing passwords\n${mask(output)}`)); }, 60_000);
      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        if (!restored && output.includes(readyMarker)) {
          restored = true;
          Promise.all([
            fs.writeFile(path.join(cluster.data, "pg_hba.conf"), HBA_SCRAM),
            fs.writeFile(path.join(cluster.data, "pg_ident.conf"), ""),
          ]).then(() => child.stdin.end("select pg_reload_conf();\n"))
            .catch(error => { child.kill(); done(error instanceof Error ? error : new Error(String(error))); });
        }
      });
      child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
      child.once("error", error => done(error));
      child.once("exit", code => {
        if (code !== 0 || !restored) done(new Error(`psql initialization failed (exit ${code}):\n${mask(output)}`));
        else done();
      });
      child.stdin.write(setupSql);
    });
    return output.match(/MONEO_OWNER_ID:([0-9a-f-]{36})/i)?.[1];
  } catch (error) {
    await Promise.all([
      fs.writeFile(path.join(cluster.data, "pg_hba.conf"), HBA_SCRAM).catch(() => {}),
      fs.writeFile(path.join(cluster.data, "pg_ident.conf"), "").catch(() => {}),
    ]);
    throw error;
  }
}

async function writeSettings(cluster: Cluster) {
  const logs = cluster.logs.replaceAll("\\", "/").replaceAll("'", "''");
  await fs.writeFile(path.join(cluster.data, "moneo.conf"), [
    "listen_addresses = '127.0.0.1'",
    `port = ${cluster.port}`,
    "unix_socket_directories = ''",
    "password_encryption = scram-sha-256",
    "timezone = 'UTC'",
    "log_timezone = 'UTC'",
    "datestyle = 'iso, mdy'",
    "row_security = on",
    "extra_float_digits = 0",
    "default_text_search_config = 'pg_catalog.english'",
    "jit = off",
    "shared_buffers = 16MB",
    "wal_buffers = 1MB",
    "work_mem = 2MB",
    "maintenance_work_mem = 16MB",
    "min_wal_size = 4MB",
    "max_wal_size = 64MB",
    "max_connections = 30",
    "max_worker_processes = 2",
    "max_parallel_workers = 0",
    "max_parallel_workers_per_gather = 0",
    "max_logical_replication_workers = 0",
    "autovacuum_max_workers = 1",
    "wal_level = minimal",
    "max_wal_senders = 0",
    "logging_collector = on",
    `log_directory = '${logs}'`,
    "log_filename = 'postgres-%a.log'",
    "log_truncate_on_rotation = on",
    "log_rotation_age = 1d",
    "log_rotation_size = 0",
    "log_line_prefix = '%m [%p] %q%u@%d '",
    "",
  ].join("\n"));
}

async function postmasterPid(data: string) {
  const text = await fs.readFile(path.join(data, "postmaster.pid"), "utf8").catch(() => "");
  const pid = Number(text.split("\n")[0]);
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

const CLOCK_SLACK_MS = 60_000;
export async function startedBeforeThisBoot(data: string, bootedAt = Date.now() - os.uptime() * 1000) {
  const startedAt = Number((await fs.readFile(path.join(data, "postmaster.pid"), "utf8").catch(() => "")).split("\n")[2]) * 1000;
  return startedAt > 0 && startedAt < bootedAt - CLOCK_SLACK_MS;
}

export async function recoverStalePid(cluster: Cluster, log: (line: string) => void) {
  const pid = await postmasterPid(cluster.data);
  if (!pid) return;
  const found = await startedBeforeThisBoot(cluster.data) ? undefined : (await processInfo([pid])).get(pid);
  const postgres = found?.exe !== undefined && path.basename(found.exe).toLowerCase() === `postgres${exe}`;
  if (postgres && (isInside(found.exe, cluster.bin) || mentions(found?.commandLine, cluster.data))) {
    log(`PostgreSQL (pid ${pid}) is still running from an earlier session; stopping it first`);
    await stopCluster(cluster);
  } else {
    log(`Removing stale postmaster.pid (pid ${pid} is ${found?.exe ? `now ${found.exe}` : "gone"})`);
    await fs.rm(path.join(cluster.data, "postmaster.pid"), { force: true });
  }
}

export async function startCluster(cluster: Cluster, log: (line: string) => void) {
  await fs.mkdir(cluster.logs, { recursive: true });
  await recoverStalePid(cluster, log);
  if (await postmasterPid(cluster.data)) throw new Error("PostgreSQL is still running from an earlier session and did not stop");
  await writeSettings(cluster);
  const { code, output } = await runProgram(program(cluster, "pg_ctl"),
    ["start", "-D", cluster.data, "-w", "-t", "120", "-l", path.join(cluster.logs, "postgres-start.log")], { timeoutMs: 150_000 });
  if (code !== 0) {
    const startLog = await fs.readFile(path.join(cluster.logs, "postgres-start.log"), "utf8").catch(() => "");
    throw new Error(`PostgreSQL did not start (pg_ctl exit ${code}):\n${output.trim()}\n${startLog.split("\n").slice(-15).join("\n")}`);
  }
  const pid = await postmasterPid(cluster.data);
  if (!pid) throw new Error("PostgreSQL started but wrote no postmaster.pid");
  return pid;
}

export async function stopCluster(cluster: Pick<Cluster, "bin" | "data">) {
  if (!(await postmasterPid(cluster.data))) return;
  const { code, output } = await runProgram(program(cluster, "pg_ctl"), ["stop", "-D", cluster.data, "-m", "fast", "-w", "-t", "60"], { timeoutMs: 90_000 });
  if (code !== 0 && !/does not exist|not running/i.test(output)) throw new Error(`pg_ctl stop failed (exit ${code}): ${output.trim()}`);
}

const FAST_SHUTDOWN = 2;
export function stopClusterBeforeWindowsEnds(data: string, waitMs = 4_000) {
  const pid = Number(readFileSync(path.join(data, "postmaster.pid"), "utf8").split("\n")[0]);
  const signals = openSync(`\\\\.\\pipe\\pgsignal_${pid}`, "r+");
  try { writeSync(signals, Buffer.from([FAST_SHUTDOWN])); } finally { closeSync(signals); }
  const deadline = Date.now() + waitMs, pause = new Int32Array(new SharedArrayBuffer(4));
  while (isAlive(pid) && Date.now() < deadline) Atomics.wait(pause, 0, 0, 20);
  return !isAlive(pid);
}

export async function runningPid(data: string) {
  const pid = await postmasterPid(data);
  return pid && isAlive(pid) ? pid : undefined;
}

export const pgProgram = program;
