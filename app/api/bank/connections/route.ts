import { withWorkspace } from "@/lib/cron";
import { loadBankConnections } from "@/lib/bank/enable-banking";

export const GET = withWorkspace(async (context) => {
  try { return Response.json(await loadBankConnections(context.supabase, context.workspace.id)); }
  catch { return Response.json({ error: "Connected banks are unavailable" }, { status: 500 }); }
});
