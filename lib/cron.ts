import { timingSafeEqual } from "node:crypto";
import { cronSecret } from "@/lib/env";
import { requireWorkspace } from "@/lib/auth";

export type AuthedWorkspace = Awaited<ReturnType<typeof requireWorkspace>>;

function authorized(request: Request) {
  const secret = cronSecret();
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? ""), expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function cronRoute(run: (request: Request) => Promise<Response>) {
  return async (request: Request) => authorized(request) ? run(request) : Response.json({ error: "Unauthorized" }, { status: 401 });
}

export function withWorkspace<A extends unknown[]>(run: (context: AuthedWorkspace, ...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    let context: AuthedWorkspace;
    try { context = await requireWorkspace(); } catch { return Response.json({ error: "Unauthorized" }, { status: 401 }); }
    return run(context, ...args);
  };
}
