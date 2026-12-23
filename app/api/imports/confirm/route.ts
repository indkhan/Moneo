import { NextResponse } from "next/server";
import { requireWorkspace } from "@/lib/auth";
import { confirmImport, ImportScopeConflict } from "@/lib/import/confirm";
import { hasServiceRoleKey } from "@/lib/env";

export async function POST(request: Request) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); }
  catch { return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); }
  if (!hasServiceRoleKey()) return NextResponse.json({ error: "Import service is not configured" }, { status: 503 });

  try {
    const form = await request.formData();
    const file = form.get("file");
    const mappingValue = form.get("mapping");
    if (!(file instanceof File) || typeof mappingValue !== "string" || mappingValue.length > 10_000_000 || file.size > 10_000_000)
      return NextResponse.json({ error: "File and mapping are required (10 MB maximum)" }, { status: 400 });
    return NextResponse.json(await confirmImport(context, file.name, Buffer.from(await file.arrayBuffer()), JSON.parse(mappingValue)));
  } catch (error) {
    if (error instanceof ImportScopeConflict) return NextResponse.json({ error: error.message, importId: error.importId }, { status: 409 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Import failed" }, { status: 400 });
  }
}
