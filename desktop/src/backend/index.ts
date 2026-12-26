import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { readManifest, restoreDump, writeBackup } from "./backup";
import { newConfig, readConfig, writeConfig, type Config } from "./config";
import { applyMigrations, bootstrap, bootstrapFiles, bundledMigrations, connect, createOwner, migrationState, revokeMigrationOwners } from "./migrations";
import { bundledMajor, checkMajor, copyEmptyCluster, EMPTY_CATALOG, initCluster, initializeCopiedCluster, isInitialized, recoverStalePid, runningPid, startCluster, stopCluster, stopClusterBeforeWindowsEnds, type Cluster } from "./postgres";
import { exe, holdPort, isAlive, openLog, platformKey, preferredPort } from "./processes";
import { adoptStoredFiles } from "./stored-files";

export type BackendPaths = { resources: string; home: string };
type Progress = (step: { id: string; label: string; state: "running" | "done" | "error"; detail?: string }) => void;
export type RunningBackend = {
  env: Record<string, string>;
  startup: { closedCleanly: boolean; steps: Record<string, number> };
  stop(): Promise<void>;
  stopBeforeWindowsEnds(): boolean;
  onExit(cb: (service: string, code: number | null) => void): void;
};
export type StartOptions = {
  appVersion?: string;
  onStep?: Progress;
  onEnv?: (env: Record<string, string>) => void;
};

export function layout(paths: BackendPaths) {
  const backend = path.join(paths.resources, "backend", platformKey());
  return {
    backend,
    pgBin: path.join(backend, "postgres", "bin"),
    pgLib: path.join(backend, "postgres", "lib"),
    migrations: path.join(paths.resources, "migrations"),
    emptyDatabase: path.join(paths.resources, "empty-database"),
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

export function checkResources(l: Layout) {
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
  const [, readInitialConfig] = await Promise.all([
    Promise.all([l.files, l.logs, l.backups, l.workflow, l.appData].map(dir => fs.mkdir(dir, { recursive: true }))),
    readConfig(l.configFile),
  ]);
  const backendLog = await openLog(l.logs, "backend");
  const note = (line: string) => backendLog.write(`${new Date().toISOString()} ${line}\n`);
  const progress = options.onStep ?? (() => {});
  const steps: Record<string, number> = {};
  const step = async <T>(id: string, label: string, work: () => Promise<T>) => {
    progress({ id, label, state: "running" });
    note(`${label}…`);
    const started = Date.now();
    try {
      const result = await work();
      progress({ id, label, state: "done" });
      steps[id] = Date.now() - started;
      note(`${label} done in ${steps[id]} ms`);
      return result;
    } catch (error) {
      progress({ id, label, state: "error", detail: (error as Error).message });
      note(`${label} failed: ${(error as Error).stack ?? error}`);
      throw error;
    }
  };

  const fresh = !isInitialized(l.data);
  let config = readInitialConfig;
  let configDirty = false;
  if (!config) {
    if (!fresh) throw new Error(`${l.data} holds a database but ${l.configFile} is missing; its passwords and keys cannot be recovered. Restore a backup.`);
    config = newConfig();
    configDirty = true;
  } else if (fresh && config.bootstrapped) {
    throw new Error(`${l.data} is missing although Moneo was set up here before. Restore a backup instead of starting empty.`);
  }
  if (options.appVersion && config.appVersion !== options.appVersion) { config.appVersion = options.appVersion; configDirty = true; }
  const secrets = config.secrets;

  const versions = { postgres: bundledPostgres(l) };
  const cluster: Cluster = { bin: l.pgBin, data: l.data, logs: path.join(l.logs, "postgres"), port: config.ports.db, password: secrets.POSTGRES_PASSWORD };
  if (!fresh) await checkMajor(cluster, versions.postgres);
  const closedCleanly = !existsSync(path.join(l.data, "postmaster.pid"));
  if (!closedCleanly) {
    note("Moneo was not closed cleanly last time; the database repairs itself first");
    if (!fresh) await recoverStalePid(cluster, note);
  }
  const dbPort = await holdPort(config.ports.db);
  if (config.ports.db !== dbPort.port) { config.ports.db = dbPort.port; configDirty = true; }
  cluster.port = dbPort.port;
  if (configDirty) { await writeConfig(l.configFile, config); configDirty = false; }
  const bundled = bundledMigrations(l.migrations);
  const latestVersion = bundled.at(-1)?.version;
  const cachedOwnerId = (fresh || config.ownerEmail === secrets.MONEO_OWNER_EMAIL) && config.ownerId ? config.ownerId : undefined;
  const env = {
    DATABASE_URL: `postgresql://postgres:${encodeURIComponent(secrets.POSTGRES_PASSWORD)}@127.0.0.1:${cluster.port}/postgres`,
    BANK_TOKEN_ENCRYPTION_KEY: secrets.BANK_TOKEN_ENCRYPTION_KEY,
    CRON_SECRET: secrets.CRON_SECRET,
    MONEO_OWNER_EMAIL: secrets.MONEO_OWNER_EMAIL,
    ...(cachedOwnerId ? { MONEO_OWNER_ID: cachedOwnerId } : {}),
    ...(latestVersion ? { MONEO_SCHEMA_VERSION: latestVersion } : {}),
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
    let copiedSchemaVersion: string | null | undefined;
    const postmaster = await step("database", fresh ? "Creating the database" : "Starting the database", async () => {
      if (fresh) {
        const copied = await copyEmptyCluster(cluster, l.emptyDatabase, note, path.join(l.appData, EMPTY_CATALOG));
        await dbPort.release();
        if (copied) {
          try {
            const pid = await startCluster(cluster, note);
            const ownerId = await initializeCopiedCluster(cluster, secrets.MONEO_OWNER_EMAIL, config.ownerId);
            copiedSchemaVersion = copied.schemaVersion;
            config.bootstrapped = true;
            config.ownerEmail = secrets.MONEO_OWNER_EMAIL;
            config.ownerId = ownerId;
            configDirty = true;
            return pid;
          } catch (error) {
            note(`Copying the empty database failed; creating one instead: ${(error as Error).message}`);
            await stopCluster(cluster).catch(() => {});
            await fs.rm(cluster.data, { recursive: true, force: true }).catch(() => {});
          }
        }
        await initCluster(cluster, paths.home);
        return startCluster(cluster, note);
      }
      await dbPort.release();
      return startCluster(cluster, note);
    });
    monitor = setInterval(() => {
      if (!stopping && !isAlive(postmaster)) { clearInterval(monitor); emitExit("postgres", null); }
    }, 2000);
    monitor.unref();

    const copiedUpToDate = copiedSchemaVersion !== undefined && copiedSchemaVersion === latestVersion;
    const returningUpToDate = !fresh && config.bootstrapped && config.schemaVersion === latestVersion
      && JSON.stringify(config.services) === JSON.stringify(versions)
      && config.ownerEmail === secrets.MONEO_OWNER_EMAIL && !existsSync(l.storage);

    let applied = 0;
    if (!copiedUpToDate && !returningUpToDate) {
      const admin = connect(cluster.port, "supabase_admin", secrets.POSTGRES_PASSWORD);
      const owner = connect(cluster.port, "postgres", secrets.POSTGRES_PASSWORD);
      dbs.push(admin, owner);
      if (!config.bootstrapped) {
        await step("bootstrap", "Setting up database roles", () => bootstrap(admin, l.bootstrap, bootstrapFiles(l.bootstrap), secrets.POSTGRES_PASSWORD));
        config.bootstrapped = true;
        configDirty = true;
        await writeConfig(l.configFile, config);
        configDirty = false;
      }

      const [state] = await Promise.all([migrationState(owner, bundled), revokeMigrationOwners(admin)]);
      if (state.newer.length)
        throw new Error(`This data was last used by a newer Moneo (database version ${state.newer.at(-1)}; this app knows up to ${latestVersion}). Install the newer Moneo, or restore a backup made with this version.`);
      const servicesChanged = config.services !== undefined && JSON.stringify(config.services) !== JSON.stringify(versions);
      if (state.applied.length && (state.pending.length || servicesChanged)) {
        await step("backup", "Backing up before the update", () => writeBackup({
          backups: l.backups, files: l.files, storage: l.storage, config, configFile: l.configFile, cluster, reason: "pre-upgrade", automatic: true, postgresVersion: versions.postgres,
        }));
      }

      applied = await step("migrate", "Updating the database", () => applyMigrations(admin, owner, l.migrations, state.pending, note));
      config.ownerId = await createOwner(admin, secrets.MONEO_OWNER_EMAIL, config.ownerId);
      if (existsSync(l.storage)) note(`Moved ${await adoptStoredFiles(l.storage, l.files)} stored file(s) to ${l.files}`);
      await Promise.all(dbs.splice(0).map(db => db.end({ timeout: 5 })));
      config.ownerEmail = secrets.MONEO_OWNER_EMAIL;
      configDirty = true;
    }

    if (config.schemaVersion !== latestVersion || JSON.stringify(config.services) !== JSON.stringify(versions) || configDirty) {
      config.schemaVersion = latestVersion ?? config.schemaVersion;
      config.services = versions;
      await writeConfig(l.configFile, config);
    }
    note(`Backend ready (database port ${cluster.port}); ${applied} migration(s) applied`);

    return {
      env,
      startup: { closedCleanly, steps },
      stop,
      stopBeforeWindowsEnds: () => { stopping = true; return stopClusterBeforeWindowsEnds(l.data); },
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
  await fs.rm(path.join(l.appData, EMPTY_CATALOG), { force: true });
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
  await writeConfig(l.configFile, { ...config, bootstrapped: true, schemaVersion: manifest.schemaVersion, services: manifest.services, ownerEmail: undefined, ownerId: undefined });
}
