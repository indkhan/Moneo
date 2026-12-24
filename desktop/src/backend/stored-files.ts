import fs from "node:fs/promises";
import path from "node:path";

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
