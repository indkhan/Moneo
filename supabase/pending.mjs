import { readdirSync } from "node:fs";
import path from "node:path";

export const migrationFiles = folder => readdirSync(folder).filter(file => file.endsWith(".sql")).sort().map(file => ({ file, version: file.split("_")[0] }));

const stepsBeforeTheBaseline = folder => migrationFiles(path.join(folder, "history")).map(({ file, version }) => ({ file: `history/${file}`, version }));

export function pendingMigrations(folder, applied) {
  const [baseline, ...later] = migrationFiles(folder), known = new Set(applied);
  const start = !applied.length || known.has(baseline.version) ? [baseline] : stepsBeforeTheBaseline(folder);
  return [...start, ...later].filter(({ version }) => !known.has(version));
}
