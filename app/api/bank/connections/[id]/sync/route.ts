import { z } from "zod";
import { withWorkspace } from "@/lib/cron";
import { enableBankingConfigured } from "@/lib/bank/enable-banking";
import { psuFrom } from "@/lib/bank/enable-banking";
import { startBankSync } from "@/lib/bank/accounts";
import { hasDatabase } from "@/lib/env";

export const POST = withWorkspace(async (context, request: Request, { params }: { params: Promise<{ id: string }> }) => {
  if (!(await enableBankingConfigured()) || !hasDatabase()) return Response.json({ error: "Bank sync is not configured" }, { status: 503 });
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ error: "Not found" }, { status: 404 });
  const connection = await context.supabase.from("bank_connections").select("status, last_synced_at").eq("id", id.data).eq("workspace_id", context.workspace.id).maybeSingle();
  if (connection.error || !connection.data) return Response.json({ error: "Not found" }, { status: 404 });
  if (connection.data.status !== "active") return Response.json({ error: "Reconnect this bank before syncing" }, { status: 409 });
  if (connection.data.last_synced_at && Date.now() - Date.parse(connection.data.last_synced_at) < 60_000)
    return Response.json({ error: "Synced less than a minute ago" }, { status: 429 });
  if (!(await startBankSync(id.data, context.workspace.id, psuFrom(request)))) return Response.json({ error: "A sync is already running" }, { status: 409 });
  return Response.json({ status: "started" });
});
