import { withWorkspace } from "@/lib/cron";
import { LOG_PAGE, listLogs, logFilterSchema } from "@/lib/logs/store";

export const GET = withWorkspace(async (context, request: Request) => {
  const filter = logFilterSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
  const entries = await listLogs(context.supabase, context.workspace.id, filter, new Date());
  return Response.json({ entries, more: entries.length === LOG_PAGE }, { headers: { "Cache-Control": "no-store" } });
});
