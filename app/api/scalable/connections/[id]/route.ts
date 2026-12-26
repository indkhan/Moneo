import { z } from "zod";
import { withWorkspace } from "@/lib/cron";
import { serviceDb } from "@/lib/service-db";
import { removeCharts } from "@/lib/scalable/portfolio";

export const DELETE = withWorkspace(async (context, _request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ error: "Not found" }, { status: 404 });
  const revoked = await serviceDb().from("scalable_connections").update({ status: "revoked", tokens_encrypted: null, pkce_verifier_encrypted: null })
    .eq("id", id.data).eq("workspace_id", context.workspace.id).select("id");
  if (revoked.error) return Response.json({ error: "Scalable could not be disconnected. Try again." }, { status: 500 });
  if (!revoked.data.length) return Response.json({ error: "Not found" }, { status: 404 });
  try { await removeCharts(context.workspace.id); } catch { return Response.json({ error: "Scalable was disconnected, but its stored charts could not be removed. Try again." }, { status: 500 }); }
  return Response.json({ status: "revoked" });
});
