import { z } from "zod";
import { withWorkspace } from "@/lib/cron";
import { jsonBodyOrNull } from "@/lib/database";

const inputSchema = z.object({ steerId: z.uuid(), requestId: z.uuid(), message: z.string().trim().min(1).max(4000) }).strict();

export const POST = withWorkspace(async (context, request: Request) => {
  const parsed = inputSchema.safeParse(await jsonBodyOrNull(request));
  if (!parsed.success) return Response.json({ error: "Invalid steer" }, { status: 400 });
  const { steerId, requestId, message } = parsed.data;
  const result = await context.supabase.rpc("steer_chat_request", { p_steer_id: steerId, p_request_id: requestId, p_message: message });
  if (result.error) return Response.json({ error: result.error.message }, { status: result.error.code === "P0002" ? 404 : 400 });
  return Response.json({ accepted: result.data === true });
});
