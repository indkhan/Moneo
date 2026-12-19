import type { getWorld } from "workflow/runtime";

type World = Pick<ReturnType<typeof getWorld>, "runs" | "queue">;

export async function resumeRunsCreatedBefore(world: World, startedAt: Date) {
  const unfinished = new Map<string, string>();
  for (const status of ["pending", "running"] as const) {
    let cursor: string | undefined;
    do {
      const page = await world.runs.list({ status, resolveData: "none", pagination: { cursor } });
      for (const run of page.data) if (run.createdAt < startedAt) unfinished.set(run.runId, run.workflowName);
      cursor = page.hasMore ? page.cursor ?? undefined : undefined;
    } while (cursor);
  }
  for (const [runId, workflowName] of unfinished) await world.queue(`__wkf_workflow_${workflowName}`, { runId });
  if (unfinished.size) console.log(`Resumed ${unfinished.size} unfinished background job(s)`);
}
