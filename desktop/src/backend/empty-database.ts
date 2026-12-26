import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { checkResources, layout } from "./index";
import { applyMigrations, bootstrap, bootstrapFiles, bundledMigrations, connect, migrationState, revokeMigrationOwners } from "./migrations";
import { EMPTY_CATALOG, EMPTY_META, initCluster, startCluster, stopCluster, type Cluster } from "./postgres";
import { preferredPort } from "./processes";

export async function buildEmptyDatabase(resources: string, scratch: string, catalogSql?: string) {
  const l = layout({ resources, home: scratch });
  checkResources(l);
  await fs.rm(l.emptyDatabase, { recursive: true, force: true });
  const password = randomBytes(24).toString("base64url");
  const cluster: Cluster = { bin: l.pgBin, data: l.emptyDatabase, logs: path.join(scratch, "logs"), port: await preferredPort(54399), password };
  await fs.mkdir(scratch, { recursive: true });
  await initCluster(cluster, scratch);
  await startCluster(cluster, () => {});
  const bundled = bundledMigrations(l.migrations);
  const schemaVersion = bundled.at(-1)?.version ?? null;
  let catalogText: string | undefined;
  try {
    const admin = connect(cluster.port, "supabase_admin", password), owner = connect(cluster.port, "postgres", password);
    try {
      await admin.unsafe("alter system set min_wal_size = '2MB'");
      await admin.unsafe("alter system set max_wal_size = '2MB'");
      await admin.unsafe("select pg_reload_conf()");
      await bootstrap(admin, l.bootstrap, bootstrapFiles(l.bootstrap), password);
      const [state] = await Promise.all([migrationState(owner, bundled), revokeMigrationOwners(admin)]);
      await applyMigrations(admin, owner, l.migrations, state.pending, () => {});
      if (catalogSql) {
        const [row] = await owner.unsafe<{ catalog: string }[]>(catalogSql);
        catalogText = row?.catalog;
      }
      await admin.unsafe("alter role supabase_admin with password null; alter role postgres with password null; checkpoint;");
    } finally {
      await Promise.all([admin, owner].map(db => db.end({ timeout: 5 })));
    }
  } finally {
    await stopCluster(cluster);
  }
  for (const leftover of ["moneo.conf", "postgresql.auto.conf", "postmaster.opts", "current_logfiles"]) await fs.rm(path.join(l.emptyDatabase, leftover), { force: true });
  const folders = (await fs.readdir(l.emptyDatabase, { recursive: true, withFileTypes: true })).filter(entry => entry.isDirectory())
    .map(entry => path.relative(l.emptyDatabase, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
  await fs.writeFile(path.join(l.emptyDatabase, EMPTY_META), JSON.stringify({ folders, schemaVersion }));
  if (schemaVersion && catalogText) {
    await fs.writeFile(path.join(l.emptyDatabase, EMPTY_CATALOG), JSON.stringify({ version: schemaVersion, catalog: catalogText }));
  }
  return l.emptyDatabase;
}
