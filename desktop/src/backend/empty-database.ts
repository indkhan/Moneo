import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { checkResources, layout } from "./index";
import { applyMigrations, bootstrap, bootstrapFiles, bundledMigrations, connect, migrationState, revokeMigrationOwners } from "./migrations";
import { FOLDER_LIST, initCluster, setLoginPasswords, startCluster, stopCluster, type Cluster } from "./postgres";
import { preferredPort } from "./processes";

export async function buildEmptyDatabase(resources: string, scratch: string) {
  const l = layout({ resources, home: scratch });
  checkResources(l);
  await fs.rm(l.emptyDatabase, { recursive: true, force: true });
  const password = randomBytes(24).toString("base64url");
  const cluster: Cluster = { bin: l.pgBin, data: l.emptyDatabase, logs: path.join(scratch, "logs"), port: await preferredPort(54399), password };
  await fs.mkdir(scratch, { recursive: true });
  await initCluster(cluster, scratch);
  await startCluster(cluster, () => {});
  try {
    const admin = connect(cluster.port, "supabase_admin", password), owner = connect(cluster.port, "postgres", password);
    try {
      await bootstrap(admin, l.bootstrap, bootstrapFiles(l.bootstrap), password);
      const [state] = await Promise.all([migrationState(owner, bundledMigrations(l.migrations)), revokeMigrationOwners(admin)]);
      await applyMigrations(admin, owner, l.migrations, state.pending, () => {});
    } finally {
      await Promise.all([admin, owner].map(db => db.end({ timeout: 5 })));
    }
  } finally {
    await stopCluster(cluster);
  }
  await setLoginPasswords(cluster, null);
  for (const leftover of ["moneo.conf", "postmaster.opts"]) await fs.rm(path.join(l.emptyDatabase, leftover), { force: true });
  const folders = (await fs.readdir(l.emptyDatabase, { recursive: true, withFileTypes: true })).filter(entry => entry.isDirectory())
    .map(entry => path.relative(l.emptyDatabase, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
  await fs.writeFile(path.join(l.emptyDatabase, FOLDER_LIST), JSON.stringify(folders));
  return l.emptyDatabase;
}
