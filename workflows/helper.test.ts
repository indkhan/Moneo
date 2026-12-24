import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { maybeStartFirstReview } from "@/lib/import/follow-up";
import { banksSyncing, beginPass, finishPass, moreArrived, sortRest } from "@/lib/organize/pass";
import { startPass } from "@/lib/organize/start-pass";
import { helper } from "./helper";

const calls = vi.hoisted(() => [] as string[]);
vi.mock("workflow", async original => ({ ...await original<typeof import("workflow")>(), getWorkflowMetadata: () => ({ workflowRunId: "wf" }), sleep: vi.fn(async (until: Date) => { calls.push("sleep"); vi.setSystemTime(until); }) }));
vi.mock("@/lib/organize/start-pass", () => ({ startPass: vi.fn() }));
vi.mock("@/lib/import/follow-up", () => ({ maybeStartFirstReview: vi.fn() }));
vi.mock("@/lib/service-db", async original => ({ ...await original<object>(), serviceDb: () => "db" }));
vi.mock("@/lib/organize/pass", () => {
  const note = (name: string) => vi.fn(async () => { calls.push(name); });
  return { beginPass: vi.fn(async () => true), sortKnown: note("known"), sortRest: note("rest"), readRest: note("read"), lookAround: note("look"), banksSyncing: vi.fn(async () => false), finishPass: vi.fn(async () => null), moreArrived: vi.fn(async () => false) };
});
beforeEach(() => { calls.length = 0; vi.clearAllMocks(); vi.useFakeTimers({ toFake: ["Date"] }).setSystemTime(Date.parse("2026-11-14T06:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

it("sorts what is known first, then asks the AI, then reads meanings, then looks around", async () => {
  await helper("run", "ws");
  expect(beginPass).toHaveBeenCalledWith("run", "ws", "wf");
  expect(calls).toEqual(["known", "rest", "read", "look"]);
  expect(finishPass).toHaveBeenCalledWith("run", "ws", []);
  expect(maybeStartFirstReview).toHaveBeenCalledWith("db", "ws");
});

it("a part that fails does not stop the others, and the pass says so", async () => {
  vi.mocked(sortRest).mockRejectedValueOnce(new Error("model down"));
  await helper("run", "ws");
  expect(calls).toEqual(["known", "read", "look"]);
  expect(finishPass).toHaveBeenCalledWith("run", "ws", ["Error: model down"]);
});

it("leaves a pass another worker already took", async () => {
  vi.mocked(beginPass).mockResolvedValueOnce(false);
  await helper("run", "ws");
  expect(calls).toEqual([]);
  expect(finishPass).not.toHaveBeenCalled();
});

it("a background pass waits out its pause and every bank still syncing, for at most half an hour", async () => {
  vi.mocked(banksSyncing).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
  await helper("run", "ws", "2026-11-14T06:03:00Z");
  expect(calls.slice(0, 4)).toEqual(["sleep", "sleep", "sleep", "known"]);
  vi.mocked(banksSyncing).mockResolvedValue(true);
  await helper("run", "ws", "2026-11-14T07:00:00Z");
  expect(Date.now()).toBe(Date.parse("2026-11-14T07:30:00Z"));
  vi.mocked(banksSyncing).mockResolvedValue(false);
});

it("starts one more pass when rows landed while it worked", async () => {
  vi.mocked(finishPass).mockResolvedValueOnce("import");
  await helper("run", "ws");
  expect(startPass).toHaveBeenCalledExactlyOnceWith("db", "ws", "import");
});

it("sorts again before it says it is done when a file landed while it worked", async () => {
  vi.mocked(moreArrived).mockResolvedValueOnce(true);
  await helper("run", "ws");
  expect(calls).toEqual(["known", "rest", "read", "look", "known", "rest", "read", "look"]);
  expect(finishPass).toHaveBeenCalledOnce();
  expect(startPass).not.toHaveBeenCalled();
});
