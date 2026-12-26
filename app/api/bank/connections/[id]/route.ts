import { z } from "zod";
import { withWorkspace } from "@/lib/cron";
import { enableBankingClient, enableBankingConfigured, EnableBankingError } from "@/lib/bank/enable-banking";
import { psuFrom } from "@/lib/bank/enable-banking";
import { serviceDb } from "@/lib/service-db";
import { decryptToken } from "@/lib/bank/enable-banking";

export const DELETE = withWorkspace(async (context, request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ error: "Not found" }, { status: 404 });
  const db = serviceDb();
  const connection = await db.from("bank_connections").select("session_id_encrypted").eq("id", id.data).eq("workspace_id", context.workspace.id).maybeSingle();
  if (connection.error || !connection.data) return Response.json({ error: "Not found" }, { status: 404 });
  if (connection.data.session_id_encrypted && await enableBankingConfigured()) {
    try {
      await (await enableBankingClient()).deleteSession(decryptToken(connection.data.session_id_encrypted, id.data), psuFrom(request));
    } catch (error) {
      if (!(error instanceof EnableBankingError && (error.expired || error.status === 404)))
        return Response.json({ error: "The bank could not be disconnected. Try again." }, { status: 502 });
    }
  }
  const revoked = await db.from("bank_connections").update({ status: "revoked", session_id_encrypted: null }).eq("id", id.data).eq("workspace_id", context.workspace.id);
  if (revoked.error) return Response.json({ error: "The bank could not be disconnected. Try again." }, { status: 500 });
  return Response.json({ status: "revoked" });
});
