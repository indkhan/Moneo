import { beforeEach, expect, it, vi } from "vitest";
import { start } from "workflow/api";
import { backlogDue, PASS_DEBOUNCE_MS, startPass } from "./start-pass";

vi.mock("workflow/api", () => ({ start: vi.fn() }));
vi.mock("@/workflows/helper", () => ({ helper: () => undefined }));

type Run = { id: string; workspace_id: string; trigger: string; status: string; rerun_trigger?: string };
let runs: Run[];
let rivalBeforeInsert: Run | null;
const active = (run: Run) => run.status === "queued" || run.status === "running";
const db = { from: () => {
  const where: [keyof Run, unknown][] = [];
  let patch: Partial<Run> | null = null;
  const rows = () => runs.filter(run => where.every(([column, value]) => Array.isArray(value) ? value.includes(run[column]) : run[column] === value));
  const query = {
    select: () => query, limit: () => query,
    eq: (column: keyof Run, value: unknown) => { where.push([column, value]); return query; },
    in: (column: keyof Run, value: unknown[]) => { where.push([column, value]); return query; },
    maybeSingle: async () => { const [row] = rows(); if (row && patch) Object.assign(row, patch); return { data: row ?? null, error: null }; },
    update: (value: Partial<Run>) => { patch = value; return query; },
    insert: (row: Omit<Run, "id" | "status">) => ({ select: () => ({ single: async () => {
      if (rivalBeforeInsert) { runs.push(rivalBeforeInsert); rivalBeforeInsert = null; }
      const run = { id: `run-${runs.length + 1}`, status: "queued", ...row };
      if (runs.some(other => other.workspace_id === run.workspace_id && active(other))) return { data: null, error: { code: "23505", message: "duplicate key" } };
      runs.push(run);
      return { data: run, error: null };
    } }) }),
  };
  return query;
} } as never;
beforeEach(() => { runs = []; rivalBeforeInsert = null; vi.clearAllMocks(); });

it("collapses background syncs into one waiting pass, and starts it at once when the owner brings something in", async () => {
  vi.useFakeTimers({ toFake: ["Date"] }).setSystemTime(Date.parse("2026-11-14T06:00:00Z"));
  expect(new Set([await startPass(db, "w1", "sync"), await startPass(db, "w1", "sync")])).toEqual(new Set(["run-1"]));
  expect(vi.mocked(start).mock.calls.map(call => call[1])).toEqual([["run-1", "w1", new Date(Date.now() + PASS_DEBOUNCE_MS).toISOString()]]);
  expect(await startPass(db, "w1", "import")).toBe("run-1");
  expect(vi.mocked(start).mock.calls.at(-1)?.[1]).toEqual(["run-1", "w1"]);
  expect(runs).toHaveLength(1);
  vi.useRealTimers();
});

it("does not wait for a bank or file the owner just added", async () => {
  await startPass(db, "w1", "import");
  expect(vi.mocked(start).mock.calls[0]?.[1]).toEqual(["run-1", "w1"]);
});

it("marks a working pass when rows land, so exactly one follows", async () => {
  runs.push({ id: "busy", workspace_id: "w1", trigger: "sync", status: "running" });
  expect(await startPass(db, "w1", "import")).toBe("busy");
  expect(runs).toEqual([expect.objectContaining({ id: "busy", rerun_trigger: "import" })]);
  expect(await startPass(db, "w1", "backlog")).toBe("busy");
  expect(start).not.toHaveBeenCalled();
});

it("two starts racing for an idle workspace end up on one pass", async () => {
  rivalBeforeInsert = { id: "rival", workspace_id: "w1", trigger: "backlog", status: "queued" };
  expect(await startPass(db, "w1", "sync")).toBe("rival");
  expect(start).not.toHaveBeenCalled();
});

const now = Date.parse("2026-11-14T12:00:00Z");
const base = { unsorted: 417, recentRuns: ["completed"], unsortedSinceLatestRun: false, aiArrived: false, retryAt: null, now };
it.each([
  ["the latest pass failed", { recentRuns: ["failed", "completed"] }, true],
  ["new rows arrived after the latest pass", { unsortedSinceLatestRun: true }, true],
  ["AI was turned on since", { aiArrived: true }, true],
  ["no pass has looked yet", { recentRuns: [] }, true],
  ["a finished pass already left these rows", {}, false],
  ["a pass is still going", { recentRuns: ["running"], unsortedSinceLatestRun: true }, false],
  ["nothing lacks a category", { unsorted: 0, recentRuns: ["failed"] }, false],
  ["three passes in a row failed", { recentRuns: ["failed", "failed", "failed"] }, false],
  ["three failures, then new rows", { recentRuns: ["failed", "failed", "failed"], unsortedSinceLatestRun: true }, true],
  ["a plan limit left rows and has reset", { retryAt: "2026-11-14T11:00:00Z" }, true],
  ["a plan limit left rows and holds, even for new rows", { retryAt: "2026-11-14T14:00:00Z", unsortedSinceLatestRun: true }, false],
])("hourly check: %s", (_case, change, expected) => { expect(backlogDue({ ...base, ...change })).toBe(expected); });
