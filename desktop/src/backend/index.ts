import { existsSync, readFileSync, readdirSync, createWriteStream, realpathSync, type WriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { spawn } from "node:child_process";
import net from "node:net";

export type BackendPaths = { resources: string; home: string };
type Progress = (step: { id: string; label: string; state: "running" | "done" | "error"; detail?: string }) => void;
export type RunningBackend = {
  env: Record<string, string>;
  stop(): Promise<void>;
  onExit(cb: (service: string, code: number | null) => void): void;
};
export type StartOptions = {
  appVersion?: string;
  onStep?: Progress;
  onEnv?: (env: Record<string, string>) => void;
};
function layout(paths: BackendPaths) {
  const backend = path.join(paths.resources, "backend", platformKey());
  return {
    backend,
    pgBin: path.join(backend, "postgres", "bin"),
    pgLib: path.join(backend, "postgres", "lib"),
    migrations: path.join(paths.resources, "migrations"),
    bootstrap: path.join(paths.resources, "bootstrap"),
    configFile: path.join(paths.home, "config.json"),
    data: path.join(paths.home, "postgres"),
    files: path.join(paths.home, "files"),
    storage: path.join(paths.home, "storage"),
    logs: path.join(paths.home, "logs"),
    backups: path.join(paths.home, "backups"),
    workflow: path.join(paths.home, "workflow"),
    appData: path.join(paths.home, "data"),
  };
}
type Layout = ReturnType<typeof layout>;
function checkResources(l: Layout) {
  const required = [path.join(l.pgBin, `postgres${exe}`), l.migrations, l.bootstrap];
  const missing = required.filter(file => !existsSync(file));
  if (missing.length) throw new Error(`The bundled backend is incomplete (run node scripts/desktop/fetch-backend.mjs): missing ${missing.join(", ")}`);
}
function bundledPostgres(l: Layout) {
  const manifest = JSON.parse(readFileSync(path.join(l.backend, "manifest.json"), "utf8")) as { postgres: { version: string } };
  return manifest.postgres.version;
}
export async function startBackend(paths: BackendPaths, options: StartOptions = {}): Promise<RunningBackend> {
  const l = layout(paths);
  checkResources(l);
  for (const dir of [l.files, l.logs, l.backups, l.workflow, l.appData]) await fs.mkdir(dir, { recursive: true });
  const backendLog = await openLog(l.logs, "backend");
  const note = (line: string) => backendLog.write(`${new Date().toISOString()} ${line}\n`);
  const progress = options.onStep ?? (() => {});
  const step = async <T>(id: string, label: string, work: () => Promise<T>) => {
    progress({ id, label, state: "running" });
    note(`${label}…`);
    const started = Date.now();
    try {
      const result = await work();
      progress({ id, label, state: "done" });
      note(`${label} done in ${Date.now() - started} ms`);
      return result;
    } catch (error) {
      progress({ id, label, state: "error", detail: (error as Error).message });
      note(`${label} failed: ${(error as Error).stack ?? error}`);
      throw error;
    }
  };

  const fresh = !isInitialized(l.data);
  let config = await readConfig(l.configFile);
  if (!config) {
    if (!fresh) throw new Error(`${l.data} holds a database but ${l.configFile} is missing; its passwords and keys cannot be recovered. Restore a backup.`);
    config = newConfig();
  } else if (fresh && config.bootstrapped) {
    throw new Error(`${l.data} is missing although Moneo was set up here before. Restore a backup instead of starting empty.`);
  }
  if (options.appVersion) config.appVersion = options.appVersion;
  await writeConfig(l.configFile, config);
  const secrets = config.secrets;

  const cluster: Cluster = { bin: l.pgBin, data: l.data, logs: path.join(l.logs, "postgres"), port: config.ports.db, password: secrets.POSTGRES_PASSWORD };
  if (!fresh) await recoverStalePid(cluster, note);
  const dbPort = await holdPort(config.ports.db);
  config.ports.db = cluster.port = dbPort.port;
  await writeConfig(l.configFile, config);
  const env = {
    DATABASE_URL: `postgresql://postgres:${encodeURIComponent(secrets.POSTGRES_PASSWORD)}@127.0.0.1:${cluster.port}/postgres`,
    BANK_TOKEN_ENCRYPTION_KEY: secrets.BANK_TOKEN_ENCRYPTION_KEY,
    CRON_SECRET: secrets.CRON_SECRET,
    MONEO_OWNER_EMAIL: secrets.MONEO_OWNER_EMAIL,
    MONEO_DATA_DIR: l.appData,
    MONEO_FILES_DIR: l.files,
    WORKFLOW_LOCAL_DATA_DIR: l.workflow,
  };
  options.onEnv?.(env);

  const listeners: ((service: string, code: number | null) => void)[] = [];
  let stopping = false;
  const emitExit = (service: string, code: number | null) => { note(`${service} stopped unexpectedly (${code})`); for (const cb of listeners) cb(service, code); };
  let monitor: NodeJS.Timeout | undefined;
  const dbs: ReturnType<typeof connect>[] = [];
  const stop = async () => {
    stopping = true;
    clearInterval(monitor);
    await Promise.all(dbs.splice(0).map(db => db.end({ timeout: 5 }).catch(() => {})));
    await dbPort.release();
    await stopCluster(cluster).catch(error => note(`Stopping PostgreSQL: ${error.message}`));
    note("Backend stopped");
    backendLog.end();
  };

  try {
    const versions = { postgres: bundledPostgres(l) };
    const postmaster = await step("database", fresh ? "Creating the database" : "Starting the database", async () => {
      if (fresh) await initCluster(cluster, paths.home);
      else await checkMajor(cluster, versions.postgres);
      await dbPort.release();
      return startCluster(cluster, note);
    });
    monitor = setInterval(() => {
      if (!stopping && !isAlive(postmaster)) { clearInterval(monitor); emitExit("postgres", null); }
    }, 2000);
    monitor.unref();

    const admin = connect(cluster.port, "supabase_admin", secrets.POSTGRES_PASSWORD);
    const owner = connect(cluster.port, "postgres", secrets.POSTGRES_PASSWORD);
    dbs.push(admin, owner);
    if (!config.bootstrapped) {
      await step("bootstrap", "Setting up database roles", () => bootstrap(admin, l.bootstrap, bootstrapFiles(l.bootstrap), secrets.POSTGRES_PASSWORD));
      config.bootstrapped = true;
      await writeConfig(l.configFile, config);
    }

    const bundled = bundledMigrations(l.migrations);
    const [state] = await Promise.all([migrationState(owner, bundled), revokeMigrationOwners(admin)]);
    if (state.newer.length)
      throw new Error(`This data was last used by a newer Moneo (database version ${state.newer.at(-1)}; this app knows up to ${bundled.at(-1)?.version}). Install the newer Moneo, or restore a backup made with this version.`);
    const servicesChanged = config.services !== undefined && JSON.stringify(config.services) !== JSON.stringify(versions);
    if (state.applied.length && (state.pending.length || servicesChanged)) {
      await step("backup", "Backing up before the update", () => writeBackup({
        backups: l.backups, files: l.files, storage: l.storage, config, configFile: l.configFile, cluster, reason: "pre-upgrade", automatic: true, postgresVersion: versions.postgres,
      }));
    }

    const applied = await step("migrate", "Updating the database", () => applyMigrations(admin, owner, l.migrations, state.pending, note));
    await createOwner(admin, secrets.MONEO_OWNER_EMAIL);
    if (existsSync(l.storage)) note(`Moved ${await adoptStoredFiles(l.storage, l.files)} stored file(s) to ${l.files}`);

    config.schemaVersion = bundled.at(-1)?.version ?? config.schemaVersion;
    config.services = versions;
    await writeConfig(l.configFile, config);
    await Promise.all(dbs.splice(0).map(db => db.end({ timeout: 5 })));
    note(`Backend ready (database port ${cluster.port}); ${applied} migration(s) applied`);

    return {
      env,
      stop,
      onExit: cb => { listeners.push(cb); },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
async function withCluster<T>(l: Layout, config: Config, work: (cluster: Cluster) => Promise<T>) {
  const cluster: Cluster = { bin: l.pgBin, data: l.data, logs: path.join(l.logs, "postgres"), port: config.ports.db, password: config.secrets.POSTGRES_PASSWORD };
  if (await runningPid(l.data)) return work(cluster);
  await recoverStalePid(cluster, () => {});
  cluster.port = await preferredPort(config.ports.db);
  await startCluster(cluster, () => {});
  try { return await work(cluster); } finally { await stopCluster(cluster); }
}
export async function backup(paths: BackendPaths, reason: string, options: { automatic?: boolean } = {}): Promise<string> {
  const l = layout(paths);
  const config = await readConfig(l.configFile);
  if (!config || !isInitialized(l.data)) throw new Error("There is no Moneo database to back up yet");
  return withCluster(l, config, async cluster => writeBackup({
    backups: l.backups, files: l.files, storage: l.storage, config, configFile: l.configFile, cluster, reason, automatic: options.automatic ?? false, postgresVersion: await bundledMajor(l.pgBin),
  }));
}
export async function restore(paths: BackendPaths, folder: string): Promise<void> {
  const l = layout(paths);
  checkResources(l);
  const manifest = await readManifest(folder);
  if (await runningPid(l.data)) throw new Error("Stop Moneo's backend before restoring a backup");
  const current = await readConfig(l.configFile);
  if (current && isInitialized(l.data)) await backup(paths, "before-restore", { automatic: false });
  const saved = JSON.parse(await fs.readFile(path.join(folder, manifest.files.config), "utf8")) as Config;
  const config: Config = { ...saved, ports: current?.ports ?? saved.ports, bootstrapped: false };
  await fs.rm(l.data, { recursive: true, force: true });
  for (const dir of [l.files, l.storage]) await fs.rm(dir, { recursive: true, force: true });
  await writeConfig(l.configFile, config);
  const cluster: Cluster = { bin: l.pgBin, data: l.data, logs: path.join(l.logs, "postgres"), port: await preferredPort(config.ports.db), password: config.secrets.POSTGRES_PASSWORD };
  await initCluster(cluster, paths.home);
  await startCluster(cluster, () => {});
  try {
    const admin = connect(cluster.port, "supabase_admin", config.secrets.POSTGRES_PASSWORD);
    try {
      await bootstrap(admin, l.bootstrap, ["00-roles.sql"], config.secrets.POSTGRES_PASSWORD);
    } finally { await admin.end({ timeout: 5 }); }
    await restoreDump(cluster, path.join(folder, manifest.files.database));
  } finally {
    await stopCluster(cluster);
  }
  for (const name of ["files", "storage"] as const) {
    const saved = manifest.files[name];
    if (saved && existsSync(path.join(folder, saved))) await fs.cp(path.join(folder, saved), l[name], { recursive: true });
  }
  await writeConfig(l.configFile, { ...config, bootstrapped: true, schemaVersion: manifest.schemaVersion, services: manifest.services });
}

type BackupManifest = {
  format: 1;
  createdAt: string;
  reason: string;
  automatic: boolean;
  appVersion?: string;
  schemaVersion?: string;
  services?: Record<string, string>;
  postgres: string;
  files: { database: string; files?: string; storage?: string; config: string };
};
const AUTOMATIC_BACKUPS_KEPT = 5;
const folderName = (reason: string) =>
  `${new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-")}-${reason.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "backup"}`;
async function writeBackup(options: { backups: string; files: string; storage: string; config: Config; configFile: string; cluster: Cluster; reason: string; automatic: boolean; postgresVersion: string }) {
  const { backups, cluster, reason } = options;
  await fs.mkdir(backups, { recursive: true });
  let folder = path.join(backups, folderName(reason));
  for (let n = 2; existsSync(folder); n++) folder = path.join(backups, `${folderName(reason)}-${n}`);
  const partial = `${folder}.partial`;
  await fs.mkdir(partial, { recursive: true });
  try {
    await mustRun(pgProgram(cluster, "pg_dump"), ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", "supabase_admin", "-d", "postgres",
      "-Fc", "-f", path.join(partial, "database.dump")], { env: { ...process.env, PGPASSWORD: cluster.password }, timeoutMs: 30 * 60_000 });
    const kept = (["files", "storage"] as const).filter(name => existsSync(options[name]));
    for (const name of kept) await fs.cp(options[name], path.join(partial, name), { recursive: true });
    await fs.copyFile(options.configFile, path.join(partial, "config.json"));
    await fs.chmod(path.join(partial, "config.json"), 0o600);
    const manifest: BackupManifest = {
      format: 1, createdAt: new Date().toISOString(), reason, automatic: options.automatic,
      appVersion: options.config.appVersion, schemaVersion: options.config.schemaVersion, services: options.config.services,
      postgres: options.postgresVersion, files: { database: "database.dump", ...Object.fromEntries(kept.map(name => [name, name])), config: "config.json" },
    };
    await fs.writeFile(path.join(partial, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    await fs.rename(partial, folder);
  } catch (error) {
    await fs.rm(partial, { recursive: true, force: true });
    throw error;
  }
  if (options.automatic) await pruneAutomatic(backups, AUTOMATIC_BACKUPS_KEPT);
  return folder;
}
async function pruneAutomatic(backups: string, keep: number) {
  const automatic: string[] = [];
  for (const entry of (await fs.readdir(backups)).sort().reverse()) {
    const manifest = await readManifest(path.join(backups, entry)).catch(() => undefined);
    if (manifest?.automatic) automatic.push(entry);
  }
  for (const entry of automatic.slice(keep)) await fs.rm(path.join(backups, entry), { recursive: true, force: true });
}
async function readManifest(folder: string): Promise<BackupManifest> {
  const manifest = JSON.parse(await fs.readFile(path.join(folder, "manifest.json"), "utf8")) as BackupManifest;
  if (manifest.format !== 1) throw new Error(`${folder} is not a Moneo Desktop backup`);
  for (const file of [manifest.files.database, manifest.files.config])
    if (!existsSync(path.join(folder, file))) throw new Error(`${folder} is incomplete: ${file} is missing`);
  return manifest;
}
async function restoreDump(cluster: Cluster, dump: string) {
  await mustRun(pgProgram(cluster, "pg_restore"), ["-h", "127.0.0.1", "-p", String(cluster.port), "-U", "supabase_admin", "-d", "postgres",
    "--exit-on-error", "--single-transaction", dump], { env: { ...process.env, PGPASSWORD: cluster.password }, timeoutMs: 60 * 60_000 });
}

type Secrets = {
  POSTGRES_PASSWORD: string;
  BANK_TOKEN_ENCRYPTION_KEY: string;
  CRON_SECRET: string;
  MONEO_OWNER_EMAIL: string;
};
type Config = {
  version: 1;
  secrets: Secrets;
  ports: { db: number };
  bootstrapped: boolean;
  schemaVersion?: string;
  services?: Record<string, string>;
  appVersion?: string;
};
const DEFAULT_PORTS = { db: 54332 };
const secret = (bytes = 32) => randomBytes(bytes).toString("base64url");
function newConfig(): Config {
  return {
    version: 1,
    secrets: {
      POSTGRES_PASSWORD: secret(24),
      BANK_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      CRON_SECRET: secret(),
      MONEO_OWNER_EMAIL: "owner@moneo.local",
    },
    ports: { ...DEFAULT_PORTS },
    bootstrapped: false,
  };
}
async function readConfig(file: string): Promise<Config | undefined> {
  if (!existsSync(file)) return undefined;
  const config = JSON.parse(await fs.readFile(file, "utf8")) as Config;
  if (config.version !== 1 || !config.secrets?.POSTGRES_PASSWORD)
    throw new Error(`${file} is not a Moneo Desktop configuration`);
  return config;
}
async function writeConfig(file: string, config: Config) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const partial = `${file}.${process.pid}.partial`;
  await fs.writeFile(partial, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(partial, file);
  await fs.chmod(file, 0o600);
}

type Db = ReturnType<typeof postgres>;
function connect(port: number, user: string, password: string, database = "postgres"): Db {
  return postgres({ host: "127.0.0.1", port, user, password, database, max: 1, onnotice: () => {}, connect_timeout: 10 });
}
async function bootstrap(db: Db, folder: string, files: string[], password: string) {
  for (const file of files) {
    const sql = readFileSync(path.join(folder, file), "utf8");
    await db.begin(tx => tx.unsafe(sql));
  }
  for (const role of ["supabase_admin", "postgres"]) await db.unsafe(`alter role ${role} with password '${password.replaceAll("'", "''")}'`);
}
const bootstrapFiles = (folder: string) => readdirSync(folder).filter(file => file.endsWith(".sql")).sort();
type MigrationFile = { file: string; version: string };
function bundledMigrations(folder: string): MigrationFile[] {
  return readdirSync(folder).filter(file => file.endsWith(".sql")).sort().map(file => ({ file, version: file.split("_")[0] }));
}
async function migrationState(db: Db, bundled: MigrationFile[]) {
  await db`create schema if not exists supabase_migrations`;
  await db`create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)`;
  const applied = (await db<{ version: string }[]>`select version from supabase_migrations.schema_migrations`).map(row => row.version);
  const latest = bundled.at(-1)?.version ?? "";
  const newer = applied.filter(version => version > latest).sort();
  const known = new Set(applied);
  return { applied, newer, pending: bundled.filter(migration => !known.has(migration.version)) };
}
const OWNERS = ["supabase_auth_admin", "supabase_storage_admin"];
async function revokeMigrationOwners(admin: Db) {
  for (const role of OWNERS) await admin.unsafe(`revoke ${role} from postgres`);
}
async function applyMigrations(admin: Db, owner: Db, folder: string, pending: MigrationFile[], log: (line: string) => void) {
  if (!pending.length) return 0;
  for (const role of OWNERS) await admin.unsafe(`grant ${role} to postgres with inherit true, set false`);
  try {
    for (const { file, version } of pending) {
      const source = readFileSync(path.join(folder, file), "utf8");
      await owner.begin(async tx => {
        await tx.unsafe(source);
        await tx`insert into supabase_migrations.schema_migrations (version, name, statements) values (${version}, ${file.slice(version.length + 1, -4)}, ${[source]})`;
      });
      log(`Applied migration ${file}`);
    }
  } finally {
    await revokeMigrationOwners(admin);
  }
  return pending.length;
}
async function createOwner(admin: Db, email: string) {
  await admin`insert into auth.users (id, aud, role, email)
    select gen_random_uuid(), 'authenticated', 'authenticated', ${email}
    where not exists (select 1 from auth.users where email = ${email})`;
}

type Cluster = { bin: string; data: string; logs: string; port: number; password: string };
const program = (cluster: Pick<Cluster, "bin">, name: string) => path.join(cluster.bin, `${name}${exe}`);
const isInitialized = (data: string) => existsSync(path.join(data, "PG_VERSION"));
async function bundledMajor(bin: string) {
  const output = await mustRun(program({ bin }, "postgres"), ["--version"], { waitForClose: true });
  const major = output.match(/PostgreSQL\)\s+(\d+)/)?.[1];
  if (!major) throw new Error(`Could not read the bundled PostgreSQL version from "${output.trim()}"`);
  return major;
}
async function checkMajor(cluster: Cluster, bundledVersion: string) {
  const data = (await fs.readFile(path.join(cluster.data, "PG_VERSION"), "utf8")).trim();
  const bundled = bundledVersion.split(".")[0];
  if (data !== bundled) throw new Error(`The database was created by PostgreSQL ${data}, but this Moneo bundles PostgreSQL ${bundled}. Install the matching Moneo version or restore a backup.`);
}
async function initCluster(cluster: Cluster, home: string) {
  await fs.mkdir(path.dirname(cluster.data), { recursive: true });
  const pwfile = path.join(home, `.initdb-${process.pid}`);
  await fs.writeFile(pwfile, cluster.password, { mode: 0o600 });
  try {
    const locales = process.platform === "win32" ? ["en-US"] : ["en_US.UTF-8", "C.UTF-8", "C"];
    let failure = "";
    for (const locale of locales) {
      await fs.rm(cluster.data, { recursive: true, force: true });
      const result = await runProgram(program(cluster, "initdb"), ["-D", cluster.data, "-U", "supabase_admin", `--pwfile=${pwfile}`,
        "--auth=scram-sha-256", "-E", "UTF8", "--locale-provider=icu", "--icu-locale=en-US", `--locale=${locale}`], { timeoutMs: 180_000 });
      if (result.code === 0) { failure = ""; break; }
      failure = result.output;
    }
    if (failure) throw new Error(`initdb failed:\n${failure.trim()}`);
  } finally {
    await fs.rm(pwfile, { force: true });
  }
  await fs.writeFile(path.join(cluster.data, "pg_hba.conf"),
    "# Moneo Desktop: password logins over TCP from this computer only; no Unix sockets.\n" +
    "# TYPE  DATABASE  USER  ADDRESS       METHOD\nhost    all       all   127.0.0.1/32  scram-sha-256\n");
  const conf = path.join(cluster.data, "postgresql.conf");
  await fs.appendFile(conf, "\n# Moneo Desktop settings, rewritten at every start.\ninclude 'moneo.conf'\n");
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
async function recoverStalePid(cluster: Cluster, log: (line: string) => void) {
  const pid = await postmasterPid(cluster.data);
  if (!pid) return;
  const found = (await processInfo([pid])).get(pid);
  const postgres = found?.exe !== undefined && path.basename(found.exe).toLowerCase() === `postgres${exe}`;
  if (postgres && (isInside(found.exe, cluster.bin) || mentions(found?.commandLine, cluster.data))) {
    log(`PostgreSQL (pid ${pid}) is still running from an earlier session; stopping it first`);
    await stopCluster(cluster);
  } else {
    log(`Removing stale postmaster.pid (pid ${pid} is ${found?.exe ? `now ${found.exe}` : "gone"})`);
    await fs.rm(path.join(cluster.data, "postmaster.pid"), { force: true });
  }
}
async function startCluster(cluster: Cluster, log: (line: string) => void) {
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
async function stopCluster(cluster: Pick<Cluster, "bin" | "data">) {
  if (!(await postmasterPid(cluster.data))) return;
  const { code, output } = await runProgram(program(cluster, "pg_ctl"), ["stop", "-D", cluster.data, "-m", "fast", "-w", "-t", "60"], { timeoutMs: 90_000 });
  if (code !== 0 && !/does not exist|not running/i.test(output)) throw new Error(`pg_ctl stop failed (exit ${code}): ${output.trim()}`);
}
async function runningPid(data: string) {
  const pid = await postmasterPid(data);
  return pid && isAlive(pid) ? pid : undefined;
}
const pgProgram = program;

const exe = process.platform === "win32" ? ".exe" : "";
function platformKey() {
  const keys: Record<string, string> = { "win32-x64": "win-x64", "darwin-arm64": "mac-arm64", "darwin-x64": "mac-x64", "linux-x64": "linux-x64" };
  const key = keys[`${process.platform}-${process.arch}`];
  if (!key) throw new Error(`Moneo Desktop has no native backend for ${process.platform}-${process.arch}`);
  return key;
}
async function openLog(logs: string, name: string): Promise<WriteStream> {
  await fs.mkdir(logs, { recursive: true });
  const file = path.join(logs, `${name}.log`);
  const stat = await fs.stat(file).catch(() => undefined);
  if (stat && stat.size > 10 * 1024 * 1024) await fs.rename(file, `${file}.1`);
  return createWriteStream(file, { flags: "a" });
}
export function runProgram(file: string, args: string[], options: { env?: NodeJS.ProcessEnv; cwd?: string; timeoutMs?: number; log?: WriteStream; waitForClose?: boolean } = {}) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(file, args, { env: options.env ?? process.env, cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let output = "";
    const collect = (chunk: Buffer) => { output += chunk.toString(); options.log?.write(chunk); };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const timer = options.timeoutMs ? setTimeout(() => { child.kill(); reject(new Error(`${path.basename(file)} timed out after ${options.timeoutMs} ms\n${output}`)); }, options.timeoutMs) : undefined;
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once(options.waitForClose ? "close" : "exit", code => { clearTimeout(timer); resolve({ code, output }); });
  });
}
async function mustRun(file: string, args: string[], options: Parameters<typeof runProgram>[2] = {}) {
  const result = await runProgram(file, args, options);
  if (result.code !== 0) throw new Error(`${path.basename(file)} ${args[0] ?? ""} failed (exit ${result.code}):\n${result.output.trim()}`);
  return result.output;
}
export function portIsFree(port: number) {
  return new Promise<boolean>(resolve => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => server.close(() => resolve(true)));
  });
}
function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}
type HeldPort = { port: number; release(): Promise<void> };
function holdExactPort(port: number) {
  return new Promise<HeldPort>((resolve, reject) => {
    const server = net.createServer(socket => socket.destroy());
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      server.unref();
      resolve({
        port: (server.address() as net.AddressInfo).port,
        release: () => new Promise(done => { server.close(() => done()); }),
      });
    });
  });
}
export function holdPort(preferred: number) {
  return holdExactPort(preferred).catch(() => holdExactPort(0));
}
async function preferredPort(port: number) {
  return (await portIsFree(port)) ? port : freePort();
}
function isAlive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}
type ProcessInfo = { exe?: string; commandLine?: string };
async function processInfo(pids: number[]): Promise<Map<number, ProcessInfo>> {
  const result = new Map<number, ProcessInfo>();
  const alive = [...new Set(pids)].filter(pid => Number.isInteger(pid) && pid > 0 && isAlive(pid));
  if (!alive.length) return result;
  if (process.platform === "win32") {
    const filter = alive.map(pid => `ProcessId=${pid}`).join(" OR ");
    const { output } = await runProgram("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`], { timeoutMs: 30_000 });
    const parsed = output.trim() ? JSON.parse(output) : [];
    for (const row of Array.isArray(parsed) ? parsed : [parsed])
      result.set(row.ProcessId, { exe: row.ExecutablePath ?? undefined, commandLine: row.CommandLine ?? undefined });
    return result;
  }
  for (const pid of alive) {
    if (process.platform === "linux") {
      const exe = await fs.readlink(`/proc/${pid}/exe`).catch(() => undefined);
      const commandLine = await fs.readFile(`/proc/${pid}/cmdline`, "utf8").then(text => text.split(String.fromCharCode(0)).join(" ")).catch(() => undefined);
      result.set(pid, { exe, commandLine });
    } else {
      const exe = (await runProgram("ps", ["-p", String(pid), "-o", "comm="])).output.trim() || undefined;
      const commandLine = (await runProgram("ps", ["-p", String(pid), "-o", "args="])).output.trim() || undefined;
      result.set(pid, { exe, commandLine });
    }
  }
  return result;
}
const comparable = (file: string) => {
  let resolved = path.resolve(file);
  try { resolved = realpathSync.native(resolved); } catch {}
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};
function isInside(file: string | undefined, dir: string) {
  if (!file) return false;
  const relative = path.relative(comparable(dir), comparable(file));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}
const mentions = (commandLine: string | undefined, file: string) => {
  const normalize = (text: string) => (process.platform === "win32" ? text.toLowerCase() : text).replaceAll("\\", "/");
  return commandLine !== undefined && normalize(commandLine).includes(normalize(path.resolve(file)));
};

export async function adoptStoredFiles(storage: string, files: string) {
  const objects = path.join(storage, "stub", "stub");
  const entries = await fs.readdir(objects, { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const versions = await Promise.all(entries.filter(entry => entry.isFile()).map(async entry => {
    const file = path.join(entry.parentPath, entry.name);
    return { file, name: path.relative(objects, entry.parentPath), saved: (await fs.stat(file)).mtimeMs };
  }));
  for (const { file, name } of versions.sort((a, b) => a.saved - b.saved)) {
    await fs.mkdir(path.dirname(path.join(files, name)), { recursive: true });
    await fs.rename(file, path.join(files, name));
  }
  await fs.rm(storage, { recursive: true, force: true });
  return new Set(versions.map(version => version.name)).size;
}
