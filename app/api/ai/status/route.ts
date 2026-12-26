import { withWorkspace } from "@/lib/cron";
import { aiAccessStatus } from "@/lib/ai/provider";

export const GET = withWorkspace(async (context) => {
  return Response.json(await aiAccessStatus(context.settings), { headers: { "Cache-Control": "no-store" } });
});
