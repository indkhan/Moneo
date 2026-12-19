import { expect, it, vi } from "vitest";
import { resumeRunsCreatedBefore } from "./workflow-recovery";

const startedAt = new Date("2026-12-19T12:00:00Z");
const run = (runId: string, createdAt: string) => ({ runId, workflowName: "importFile", createdAt: new Date(createdAt) });

it("resumes every job left by the last session once, and never queues again a job started since this launch", async () => {
  const pages = {
    pending: { first: { data: [run("old-pending", "2026-12-19T11:00:00Z")], hasMore: true, cursor: "next" }, next: { data: [run("new-import", "2026-12-19T12:00:01Z")], hasMore: false, cursor: null } },
    running: { first: { data: [run("old-running", "2026-12-18T09:00:00Z"), run("old-pending", "2026-12-19T11:00:00Z")], hasMore: false, cursor: null } },
  };
  const queue = vi.fn(async () => ({ messageId: null }));
  const list = async ({ status, pagination }: { status: "pending" | "running"; pagination: { cursor?: string } }) =>
    (pages[status] as Record<string, unknown>)[pagination.cursor ?? "first"];
  await resumeRunsCreatedBefore({ runs: { list }, queue } as never, startedAt);
  expect(queue.mock.calls).toEqual([
    ["__wkf_workflow_importFile", { runId: "old-pending" }],
    ["__wkf_workflow_importFile", { runId: "old-running" }],
  ]);
});
