import { requireWorkspace } from "@/lib/auth";
import { z } from "zod";
import { decideImportRow } from "@/lib/import/decide-row";
import { reviewErrorMessage } from "@/lib/import/review-error";
import { pendingSettlementSchema } from "@/lib/finance/pending-holds";

const reviewSchema = z.object({ sourceId: z.string().min(1), action: z.enum(["accept", "reject", "undo"]),
  decisionId: z.uuid().optional(), expectedRouteId: z.string().uuid().nullable().optional(), accountId: z.string().uuid().optional(),
  expectedAccountVersion: z.number().int().positive().optional(), settlement: pendingSettlementSchema.optional() }).strict()
  .refine(input => !input.settlement || input.action === "accept", "Only accepted posted evidence can settle a hold");

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); }
  catch { return Response.json({ error: "Unauthorized" }, { status: 401 }); }
  const { id } = await params;
  try {
    const { sourceId, action, decisionId, expectedRouteId, accountId, expectedAccountVersion, settlement } = reviewSchema.parse(await request.json());
    const { supabase, workspace } = context;
    const { data: source, error: sourceError } = await supabase.from("source_transactions")
      .select("id, row_number, original_row, status, normalized_row").eq("id", sourceId).eq("import_id", id)
      .eq("workspace_id", workspace.id).maybeSingle();
    if (sourceError) throw sourceError;
    if (!source) return Response.json({ error: "Review row not found" }, { status: 404 });
    if (action === "undo") {
      const eventId = z.uuid().parse(decisionId);
      const { data: decision } = await supabase.from("import_row_decisions").select("id").eq("id", eventId).eq("source_id", sourceId).eq("workspace_id", workspace.id).maybeSingle();
      if (!decision) return Response.json({ error: "Review history not found" }, { status: 404 });
      const result = await supabase.rpc("undo_import_row_decision", { p_decision_id: eventId });
      if (result.error) return Response.json({ error: reviewErrorMessage(result.error.message) }, { status: 409 });
      return Response.json({ status: result.data.status });
    }
    const result = await decideImportRow(context, id, source, { sourceId, action, expectedRouteId, accountId, expectedAccountVersion, settlement });
    if (result.error) return Response.json({ error: reviewErrorMessage(result.error.message) }, { status: result.error.code === "PT409" ? 409 : 400 });
    return Response.json({ status: result.data.status });
  } catch (error) {
    return Response.json({ error: reviewErrorMessage(error instanceof Error ? error.message : "") }, { status: 400 });
  }
}
