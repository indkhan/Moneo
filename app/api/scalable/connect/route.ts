import { randomUUID } from "node:crypto";
import { withWorkspace } from "@/lib/cron";
import { serviceDb } from "@/lib/service-db";
import { encryptToken } from "@/lib/bank/enable-banking";
import { authorizeUrl, pkcePair, registerClient } from "@/lib/scalable/client";
import { scalableConfigured, scalableRedirectUri } from "@/lib/scalable/server";
import { logError } from "@/lib/log";
import { connectOnComputer, fromRemoteDevice } from "@/lib/remote-device";

export const POST = withWorkspace(async (context, request: Request) => {
  if (fromRemoteDevice(request.headers)) return Response.json({ error: connectOnComputer("The Scalable login") }, { status: 409 });
  if (!scalableConfigured()) return Response.json({ error: "Scalable is not configured" }, { status: 503 });
  try {
    const redirectUri = scalableRedirectUri();
    const clientId = await registerClient(redirectUri);
    const { verifier, challenge } = pkcePair();
    const id = randomUUID();
    const pending = await serviceDb().from("scalable_connections").insert({ id, workspace_id: context.workspace.id, client_id: clientId,
      redirect_uri: redirectUri, pkce_verifier_encrypted: encryptToken(verifier, id) }).select("auth_state").single();
    if (pending.error) throw pending.error;
    return Response.json({ url: authorizeUrl({ clientId, redirectUri, state: pending.data.auth_state, challenge }) });
  } catch (error) {
    logError("sync", "scalable_connect_failed", "Scalable connect failed", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "The Scalable connection could not be started" }, { status: 502 });
  }
});
