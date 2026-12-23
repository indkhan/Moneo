import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { adoptStoredFiles } from "./stored-files";

it("keeps every stored file when an older Moneo is updated, using the newest version of each", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "moneo-stored-files-"));
  try {
    const storage = path.join(home, "storage"), files = path.join(home, "files");
    const save = async (name: string, version: string, text: string, saved: number) => {
      const file = path.join(storage, "stub", "stub", name, version);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
      await fs.utimes(file, saved, saved);
    };
    await save("imports/workspace/statement.csv", "b", "newer", 2_000);
    await save("imports/workspace/statement.csv", "c", "older", 1_000);
    await save("chat/workspace/receipt.pdf", "a", "receipt", 1_000);

    expect(await adoptStoredFiles(storage, files)).toBe(2);
    expect(await fs.readFile(path.join(files, "imports/workspace/statement.csv"), "utf8")).toBe("newer");
    expect(await fs.readFile(path.join(files, "chat/workspace/receipt.pdf"), "utf8")).toBe("receipt");
    expect(existsSync(storage)).toBe(false);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});
