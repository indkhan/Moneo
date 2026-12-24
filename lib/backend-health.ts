import "server-only";
import { access, mkdir } from "node:fs/promises";
import { filesDir, hasDatabase } from "@/lib/env";
import { serviceDb } from "@/lib/service-db";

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
