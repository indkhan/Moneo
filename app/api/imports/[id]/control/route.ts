import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { hasServiceRoleKey } from "@/lib/env";
import { controlImport } from "@/lib/import/control";
import { jsonBodyOrNull } from "@/lib/json-body";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { return Response.json({ error: "Unauthorized" }, { status: 401 }); }
  const id = z.uuid().safeParse((await params).id);
  const input = z.object({ action: z.enum(["cancel", "resume"]), requestId: z.uuid() }).strict().safeParse(await jsonBodyOrNull(request));
  if (!id.success || !input.success) return Response.json({ error: "Invalid import control" }, { status: 400 });
  if (input.data.action === "resume" && !hasServiceRoleKey()) return Response.json({ error: "Import service is not configured" }, { status: 503 });
  const result = await controlImport(context, id.data, input.data.action, input.data.requestId);
  return "error" in result ? Response.json({ error: result.error, ...(result.importStatus ? { status: result.importStatus } : {}) }, { status: result.code }) : Response.json(result);
}
