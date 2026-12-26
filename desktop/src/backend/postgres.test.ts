import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { copyEmptyCluster, EMPTY_META, startedBeforeThisBoot } from "./postgres";

let data: string;
beforeEach(() => { data = mkdtempSync(path.join(os.tmpdir(), "moneo-postgres-")); });
afterEach(() => { rmSync(data, { recursive: true, force: true }); });

const bootedAt = Date.parse("2026-12-24T20:00:00Z");
const leftBehind = (startedAt: string) => writeFileSync(path.join(data, "postmaster.pid"), `4321\n${data}\n${Date.parse(startedAt) / 1000}\n5432\n`);

it("knows a database left from before the computer restarted is not running, without asking Windows", async () => {
  leftBehind("2026-12-24T13:00:00Z");
  expect(await startedBeforeThisBoot(data, bootedAt)).toBe(true);
});

it("still checks a database started since then, and one whose start is unknown", async () => {
  leftBehind("2026-12-24T20:05:00Z");
  expect(await startedBeforeThisBoot(data, bootedAt)).toBe(false);
  writeFileSync(path.join(data, "postmaster.pid"), "4321\n");
  expect(await startedBeforeThisBoot(data, bootedAt)).toBe(false);
});

it.runIf(process.platform === "win32")("copies the empty database on Windows with user-locked SSPI setup and preserves schema version", async () => {
  const empty = path.join(data, "empty"), dest = path.join(data, "cluster");
  mkdirSync(empty, { recursive: true });
  writeFileSync(path.join(empty, "PG_VERSION"), "17\n");
  writeFileSync(path.join(empty, EMPTY_META), JSON.stringify({ folders: ["pg_notify", "pg_tblspc"], schemaVersion: "20261225" }));
  const copied = await copyEmptyCluster({ bin: data, data: dest, logs: data, port: 54332, password: "pw" }, empty, () => {});
  expect(copied).toEqual({ schemaVersion: "20261225" });
  expect(existsSync(path.join(dest, "pg_notify"))).toBe(true);
  expect(existsSync(path.join(dest, EMPTY_META))).toBe(false);
  expect(readFileSync(path.join(dest, "pg_hba.conf"), "utf8")).toContain("sspi map=moneo_init include_realm=0");
  expect(readFileSync(path.join(dest, "pg_ident.conf"), "utf8")).toContain(`moneo_init "${os.userInfo().username.replaceAll("\"", "\"\"")}" supabase_admin`);
});
