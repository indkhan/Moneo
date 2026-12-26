import { withWorkspace } from "@/lib/cron";
import { confirmImport, ImportScopeConflict } from "@/lib/import/confirm";
import { hasDatabase } from "@/lib/env";

export const POST = withWorkspace(async (context, request: Request) => {
  if (!hasDatabase()) return Response.json({ error: "Import service is not configured" }, { status: 503 });

  try {
    const form = await request.formData();
    const file = form.get("file");
    const mappingValue = form.get("mapping");
    if (!(file instanceof File) || typeof mappingValue !== "string" || mappingValue.length > 10_000_000 || file.size > 10_000_000)
      return Response.json({ error: "File and mapping are required (10 MB maximum)" }, { status: 400 });
    return Response.json(await confirmImport(context, file.name, Buffer.from(await file.arrayBuffer()), JSON.parse(mappingValue)));
  } catch (error) {
    if (error instanceof ImportScopeConflict) return Response.json({ error: error.message, importId: error.importId }, { status: 409 });
    return Response.json({ error: error instanceof Error ? error.message : "Import failed" }, { status: 400 });
  }
});
