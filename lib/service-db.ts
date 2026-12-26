import "server-only";
import { clientOver, inProcessFetch } from "@/lib/db/client";
import { type Identity, systemSql } from "@/lib/db/engine";
import { databaseUrl, filesDir, hasDatabase, cronSecret, ownerEmail, ownerIdEnv } from "./env";
import { access, mkdir } from "node:fs/promises";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { TEST_HEADER, TEST_SESSION_COOKIE, testSessionUser } from "./test-session";
import type { getWorld } from "workflow/runtime";

const TRANSIENT = /is not reachable|CONNECTION_CLOSED|CONNECTION_ENDED|CONNECT_TIMEOUT|57P0[123]|socket hang up|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|UND_ERR_SOCKET|fetch failed|bad gateway|service unavailable|gateway time-?out/i;
const TRANSIENT_STATUS = new Set([502, 503, 504]);
function codes(error: unknown): string[] {
  if (!error || typeof error !== "object") return [];
  const { code, cause, errors } = error as { code?: unknown; cause?: unknown; errors?: unknown };
  return [...(typeof code === "string" ? [code] : []), ...codes(cause), ...(Array.isArray(errors) ? errors.flatMap(codes) : [])];
}
export function isTransientDbError(error: unknown): boolean {
  if (!error) return false;
  if (codes(error).some(code => TRANSIENT.test(code))) return true;
  const message = error instanceof Error ? `${error.message} ${codes(error).join(" ")}` : typeof error === "object" && "message" in error ? String(error.message) : String(error);
  return TRANSIENT.test(message);
}
const refused = (error: unknown) => codes(error).includes("ECONNREFUSED");
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
export function retryingFetch(delays: number[] = [250, 1000, 3000], base: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return async (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const read = method === "GET" || method === "HEAD";
    for (let attempt = 0; ; attempt++) {
      const last = attempt >= delays.length || init?.signal?.aborted || init?.body instanceof ReadableStream;
      try {
        const response = await base(input, init);
        if (last || !read || !TRANSIENT_STATUS.has(response.status)) return response;
        await response.body?.cancel();
      } catch (error) {
        if (last || !(read ? isTransientDbError(error) : refused(error))) throw error;
      }
      await wait(delays[attempt]);
    }
  };
}
const bounded = (base: typeof fetch, signal: AbortSignal): typeof fetch => (input, init) => base(input, { ...init, signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]) });
function connect(identity: Identity, signal?: AbortSignal) {
  const url = databaseUrl();
  if (!url) throw new Error("The database is not configured");
  const transport = inProcessFetch(url, filesDir(), identity);
  return clientOver(signal ? bounded(transport, signal) : retryingFetch(undefined, transport));
}
export const serviceDb = (signal?: AbortSignal) => connect({ role: "service_role" }, signal);
export const ownerDb = (ownerId: string) => connect({ role: "authenticated", userId: ownerId });

export type ServiceCheck = { name: string; ok: boolean; ms: number };
const TIMEOUT_MS = 3000;
async function timed(name: string, check: () => Promise<boolean>): Promise<ServiceCheck> {
  const started = performance.now();
  const ok = await check().catch(countsAsDownWhenItCannotBeReached);
  return { name, ok, ms: Math.round(performance.now() - started) };
}
function countsAsDownWhenItCannotBeReached() {
  return false;
}
export async function backendHealth(): Promise<ServiceCheck[] | null> {
  if (!hasDatabase()) return null;
  return Promise.all([
    timed("Database", async () => !(await serviceDb().from("workspaces").select("id").limit(1).abortSignal(AbortSignal.timeout(TIMEOUT_MS))).error),
    timed("File storage", async () => { await mkdir(filesDir(), { recursive: true }); await access(filesDir()); return true; }),
  ]);
}

export type FirstRunState = { ai: boolean; aiSkipped: boolean; money: boolean };
type AiStep = "on" | "skipped" | "todo";
export type FirstRun = { show: boolean; ai: AiStep; money: boolean; canCustomize: boolean };
export function firstRun({ ai, aiSkipped, money }: FirstRunState): FirstRun {
  const aiStep: AiStep = ai ? "on" : aiSkipped ? "skipped" : "todo";
  return { show: aiStep === "todo" || !money, ai: aiStep, money, canCustomize: money };
}
const anyRow = async (query: PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>) => {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
};
export const loadFirstRun = cache(async (
  db: SupabaseClient,
  workspaceId: string,
  ai: Promise<boolean>,
  known?: { money?: boolean; aiSkipped?: boolean },
) => {
  const [money, aiSkipped, aiOn] = await Promise.all([
    known?.money ? Promise.resolve(true) : Promise.all([
      anyRow(db.from("accounts").select("id").eq("workspace_id", workspaceId).is("archived_at", null).limit(1)),
      anyRow(db.from("wealth_items").select("id").eq("workspace_id", workspaceId).is("removed_at", null).limit(1)),
      anyRow(db.from("transactions").select("id").eq("workspace_id", workspaceId).limit(1)),
    ]).then(([accounts, wealth, transactions]) => accounts || wealth || transactions),
    known?.aiSkipped !== undefined ? Promise.resolve(known.aiSkipped) : db.from("workspace_settings").select("ai_setup_skipped_at").eq("workspace_id", workspaceId).maybeSingle().then(skipped => {
      if (skipped.error) throw new Error(skipped.error.message);
      return Boolean(skipped.data?.ai_setup_skipped_at);
    }),
    ai,
  ]);
  return firstRun({ ai: aiOn, aiSkipped, money });
});

let owner: { email: string; id: string } | undefined;
let ownerPending: { email: string; promise: Promise<string | null> } | undefined;
async function ownerId(): Promise<string | null> {
  const email = ownerEmail(), url = databaseUrl();
  if (!email || !url) return null;
  const knownId = ownerIdEnv();
  if (knownId) return knownId;
  if (owner?.email === email) return owner.id;
  if (ownerPending?.email === email) return ownerPending.promise;
  const promise = systemSql(url)<{ id: string }[]>`select id from auth.users where email = ${email}`
    .then(([row]) => {
      if (row) owner = { email, id: row.id };
      return row?.id ?? null;
    })
    .finally(() => { if (ownerPending?.promise === promise) ownerPending = undefined; });
  ownerPending = { email, promise };
  return promise;
}
export async function currentUserId(): Promise<string | null> {
  const [jar, sent] = await Promise.all([cookies(), headers()]);
  const session = jar.get(TEST_SESSION_COOKIE)?.value;
  if (session || sent.has(TEST_HEADER)) return testSessionUser(session, cronSecret());
  return ownerId();
}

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
