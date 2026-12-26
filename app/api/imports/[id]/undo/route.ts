import { withWorkspace } from "@/lib/cron";
import { undoImport } from "@/lib/import/confirm";

type UndoPreview = {
  import_id: string;
  filename: string;
  status: string;
  total_rows: number;
  new_rows: number;
  matched_rows: number;
  review_rows: number;
  rejected_rows: number;
  deletable_transactions: number;
  deletable_balances: number;
  blockers: string[];
  safe: boolean;
};

export const GET = withWorkspace(async (context, _request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const result = await context.supabase.rpc("preview_import_undo", { p_import_id: id });
  if (result.error) return Response.json({ error: result.error.message }, { status: 400 });
  return Response.json(result.data as UndoPreview);
});

export const POST = withWorkspace(async (context, request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Confirmation with counts is required" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Confirm undo with current preview counts" }, { status: 400 });
  }
  const input = body as { confirm?: unknown; expectedTransactions?: unknown; expectedBalances?: unknown };
  if (
    input.confirm !== true ||
    typeof input.expectedTransactions !== "number" ||
    !Number.isInteger(input.expectedTransactions) ||
    input.expectedTransactions < 0 ||
    typeof input.expectedBalances !== "number" ||
    !Number.isInteger(input.expectedBalances) ||
    input.expectedBalances < 0
  ) {
    return Response.json({ error: "Confirm undo with current preview counts" }, { status: 400 });
  }
  try { return Response.json(await undoImport(context, id, { transactions: input.expectedTransactions, balances: input.expectedBalances })); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Could not undo this import" }, { status: 400 }); }
});
