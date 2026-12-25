import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

it("keeps version output delivered after process exit (PR #206 Intel Mac relaunch)", async () => {
  const { spawn } = await import("node:child_process");
  const { runProgram } = await import("./processes");
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  vi.mocked(spawn).mockReturnValue(child as never);
  const result = runProgram("postgres", ["--version"], { waitForClose: true });
  child.emit("exit", 0);
  child.stdout.write("postgres (PostgreSQL) 17.11\n");
  child.emit("close", 0);
  expect(await result).toEqual({ code: 0, output: "postgres (PostgreSQL) 17.11\n" });
});

it("keeps a chosen port from other programs until Moneo's own service takes it", async () => {
  const { holdPort, portIsFree } = await import("./processes");
  const held = await holdPort(0);
  try {
    expect(await portIsFree(held.port)).toBe(false);
    const other = await holdPort(held.port);
    expect(other.port).not.toBe(held.port);
    await other.release();
  } finally { await held.release(); }
  expect(await portIsFree(held.port)).toBe(true);
});

it("copies the empty database folder whole, empty folders included", async () => {
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } = await import("node:fs");
  const os = await import("node:os"), path = await import("node:path");
  const { copyFolder } = await import("./processes");
  const work = mkdtempSync(path.join(os.tmpdir(), "moneo-copy-"));
  try {
    const from = path.join(work, "from");
    mkdirSync(path.join(from, "base", "1"), { recursive: true });
    mkdirSync(path.join(from, "pg_tblspc"));
    writeFileSync(path.join(from, "PG_VERSION"), "17\n");
    for (let file = 0; file < 40; file++) writeFileSync(path.join(from, "base", "1", String(file)), `relation ${file}`);
    await copyFolder(from, path.join(work, "to"));
    expect(readFileSync(path.join(work, "to", "PG_VERSION"), "utf8")).toBe("17\n");
    expect(readFileSync(path.join(work, "to", "base", "1", "39"), "utf8")).toBe("relation 39");
    expect(existsSync(path.join(work, "to", "pg_tblspc"))).toBe(true);
  } finally { rmSync(work, { recursive: true, force: true }); }
});
