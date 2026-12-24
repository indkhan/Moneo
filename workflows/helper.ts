"use workflow";

import { getWorkflowMetadata, sleep } from "workflow";
import { maybeStartFirstReview } from "@/lib/import/follow-up";
import { logError } from "@/lib/log";
import { banksSyncing, beginPass, finishPass, lookAround, moreArrived, readRest, sortKnown, sortRest } from "@/lib/organize/pass";
import { startPass } from "@/lib/organize/start-pass";
import { serviceDb } from "@/lib/service-db";

const SYNC_WAIT_MS = 30 * 60_000, SYNC_POLL_MS = 60_000;
const hourlyChecksRetryFollowUps = () => {};

export async function helper(runId: string, workspaceId: string, notBefore?: string) {
  "use workflow";
  if (notBefore) {
    await sleep(new Date(notBefore));
    const deadline = Date.parse(notBefore) + SYNC_WAIT_MS;
    while (Date.now() < deadline && await syncingStep(workspaceId)) await sleep(new Date(Math.min(Date.now() + SYNC_POLL_MS, deadline)));
  }
  if (!await beginStep(runId, workspaceId, getWorkflowMetadata().workflowRunId)) return;
  let problems: string[];
  do {
    problems = [];
    for (const step of [sortKnownStep, sortRestStep, readRestStep, lookAroundStep]) try { await step(runId, workspaceId); } catch (error) { problems.push(await problemStep(workspaceId, String(error))); }
  } while (await moreArrivedStep(runId, workspaceId));
  const rerun = await finishStep(runId, workspaceId, problems);
  try { if (rerun) await rerunStep(workspaceId, rerun); await firstReviewStep(workspaceId); } catch { hourlyChecksRetryFollowUps(); }
}

async function beginStep(runId: string, workspaceId: string, workflowRunId: string) { "use step"; return beginPass(runId, workspaceId, workflowRunId); }
async function sortKnownStep(runId: string, workspaceId: string) { "use step"; await sortKnown(runId, workspaceId); }
async function sortRestStep(runId: string, workspaceId: string) { "use step"; await sortRest(runId, workspaceId); }
sortRestStep.maxRetries = 1;
async function readRestStep(runId: string, workspaceId: string) { "use step"; await readRest(runId, workspaceId); }
readRestStep.maxRetries = 1;
async function lookAroundStep(runId: string, workspaceId: string) { "use step"; await lookAround(runId, workspaceId); }
async function moreArrivedStep(runId: string, workspaceId: string) { "use step"; return moreArrived(runId, workspaceId); }
async function finishStep(runId: string, workspaceId: string, problems: string[]) { "use step"; return finishPass(runId, workspaceId, problems); }
async function syncingStep(workspaceId: string) { "use step"; return banksSyncing(workspaceId); }
async function rerunStep(workspaceId: string, trigger: "import" | "sync") { "use step"; await startPass(serviceDb(), workspaceId, trigger); }
async function firstReviewStep(workspaceId: string) { "use step"; await maybeStartFirstReview(serviceDb(), workspaceId); }
async function problemStep(workspaceId: string, problem: string) { "use step"; logError("jobs", "pass.step_failed", "Part of sorting failed", problem, { workspaceId }); return problem.slice(0, 500); }
