import { requireWorkspace } from "@/lib/auth";
import { aiAccessStatus } from "@/lib/ai/provider";

export async function GET() {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { return Response.json({ error: "Unauthorized" }, { status: 401 }); }
  return Response.json(await aiAccessStatus(context.settings), { headers: { "Cache-Control": "no-store" } });
}
