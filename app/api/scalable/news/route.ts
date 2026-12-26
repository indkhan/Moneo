import { withWorkspace } from "@/lib/cron";
import { ScalableError } from "@/lib/scalable/client";
import { activeScalableConnection, investmentsSecurity, securityInput } from "@/lib/scalable/server";
import { withScalable } from "@/lib/scalable/server";

export const maxDuration = 30;

export const GET = withWorkspace(async (context, request: Request) => {
  const input = securityInput.safeParse({ action: "news", isin: new URL(request.url).searchParams.get("isin") ?? undefined });
  if (!input.success) return Response.json({ error: "Not found" }, { status: 404 });
  const connection = await activeScalableConnection(context.workspace.id);
  if (!connection) return Response.json({ error: "Connect Scalable again to read its news." }, { status: 409 });
  try {
    const news = await withScalable(connection.id, context.workspace.id, mcp => investmentsSecurity(mcp, input.data));
    return Response.json(news, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ScalableError && error.expired) return Response.json({ error: error.message }, { status: 409 });
    return Response.json({ error: "Scalable could not load the news. Try again." }, { status: 502 });
  }
});
