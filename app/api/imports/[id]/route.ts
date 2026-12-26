import { withWorkspace } from "@/lib/cron";

export const GET = withWorkspace(async (context, _request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const result = await context.supabase.from("imports")
    .select("id, filename, status, run_version, total_rows, new_rows, matched_rows, review_rows, classification_review_rows, rejected_rows, error")
    .eq("id", id).eq("workspace_id", context.workspace.id).maybeSingle();
  if (result.error) return Response.json({ error: result.error.message }, { status: 500 });
  if (!result.data) return Response.json({ error: "Import not found" }, { status: 404 });
  return Response.json(result.data);
});
