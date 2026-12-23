import "server-only";
import { clientOver, inProcessFetch } from "@/lib/db/client";
import type { Identity } from "@/lib/db/engine";
import { databaseUrl, filesDir } from "@/lib/env";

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
