import { generateObject } from "ai";
import { modelForSettings } from "@/lib/ai/provider";
import { requireAiScope, type WorkspaceSettings } from "@/lib/settings";
import { requireWorkspace } from "@/lib/auth";
import { readCsv, statementIban } from "@/lib/import/bytes";
import { mappingSchema, NO_TRANSACTIONS, maskAccountNumbers, workbookScopeSchema, previewImport, proposeAccountRoutes, proposeStatementTimezones, validateAiMapping, provenNumericConvention, friendlyAccountName } from "@/lib/import/csv";
import { inspectExcel } from "@/lib/import/excel";
import { fileAccounts } from "@/lib/import/destination";
import { detectStatementFormat, draftMapping, proposeKnownStatementMapping } from "@/lib/import/propose";

export async function POST(request: Request) {
  let workspaceCurrency: string;
  let workspaceId: string;
  let settings: WorkspaceSettings | undefined;
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try {
    context = await requireWorkspace();
    workspaceCurrency = context.workspace.display_currency;
    workspaceId = context.workspace.id;
    settings = context.settings;
  } catch {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !/\.(csv|xlsx)$/i.test(file.name) || file.size > 10_000_000)
    return Response.json({ error: "Choose a CSV or XLSX file under 10 MB" }, { status: 400 });

  try {
    const supplied = form.get("mapping");
    if (typeof supplied === "string" && supplied.length > 10_000_000) throw new Error("Reviewed mapping exceeds the 10 MB limit");
    const suppliedMapping = typeof supplied === "string" ? JSON.parse(supplied) : undefined;
    const selected = form.get("workbookScope");
    if (typeof selected === "string" && selected.length > 100_000) throw new Error("Workbook scope exceeds its limit");
    const scopeInput = typeof selected === "string" ? JSON.parse(selected) : suppliedMapping?.workbookScope;
    const workbookScope = scopeInput ? workbookScopeSchema.parse(scopeInput) : undefined;
    const workbook = file.name.toLowerCase().endsWith(".xlsx") ? await inspectExcel(await file.arrayBuffer(), workbookScope) : undefined;
    if (workbook && !workbookScope) return Response.json({ headers: [], sample: [], mapping: null, preview: null, workbook: {inventory: workbook.inventory}, needsWorkbookSelection: true });
    if (!workbook && workbookScope) throw new Error("Workbook scope is only valid for XLSX files");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const rows = workbook?.rows ?? readCsv(bytes);
    if (!rows.length) throw new Error(NO_TRANSACTIONS);
    const headers = Object.keys(rows[0]).filter(header => !header.startsWith("__moneo_csv_"));
    const suggestedAccountName = friendlyAccountName(file.name);
    const knownMapping = proposeKnownStatementMapping(rows, suggestedAccountName, workspaceCurrency);
    let mapping;
    let preview;
    let previewError: string | undefined;
    let aiError: string | undefined;
    if (typeof supplied === "string") {
      mapping = proposeStatementTimezones(rows, proposeAccountRoutes(rows, suppliedMapping), settings?.timezone);
    } else if (knownMapping) {
      mapping = proposeStatementTimezones(rows, { ...knownMapping, timestampTimezoneConfirmed: true }, settings?.timezone);
    } else {
      try {
        requireAiScope(settings, "imports");
        const result = await generateObject({
          model: await modelForSettings(settings, "imports", { workspaceId }),
          abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
          maxRetries: 0,
          maxOutputTokens: 1800,
          schema: mappingSchema,
          prompt: `Return one JSON object with exactly these required keys: accountName (use ${JSON.stringify(suggestedAccountName)}), currencyCode (three uppercase letters), dateColumn, descriptionColumn, dateFormat (exactly "iso", "dmy", or "mdy"), and amountSign (exactly "signed" or "outflow-positive"). Optional keys are amountColumn, debitColumn, creditColumn, currencyColumn, balanceColumn, merchantColumn, categoryColumn, externalIdColumn, and statusColumn. Omit unused optional keys. Do not use keys such as "currency" or date formats such as "yyyy-MM-dd". Propose a financial statement column mapping. Return only values justified by headers and sample rows. Sign convention: positive means money entering the account; negative means money leaving it. Use amountSign "outflow-positive" only if positive amounts represent expenses. For separate debit/credit columns, include both and omit amountColumn. For a single amount column, include amountColumn and omit debitColumn/creditColumn. dateFormat must match the data. Currency is a three-letter code; when the file has no currency column, use workspace display currency ${workspaceCurrency} as a provisional default. Include merchantColumn only when a header clearly holds merchant/counterparty names, and categoryColumn only when a header clearly holds categories; otherwise omit them. Include statusColumn only when a header clearly holds an explicit posted/pending indicator (values like posted, pending, or COMPLETED); include accountColumn/productColumn for explicit account/product headers. Account routes will be proposed deterministically from all rows for user review; omit accountRoutes. Otherwise omit statusColumn and all rows default to posted. Do not invent columns.\nHeaders: ${JSON.stringify(headers)}\nSample rows: ${maskAccountNumbers(JSON.stringify(rows.slice(0, 8)))}`,
        });
        mapping = proposeStatementTimezones(rows, { ...validateAiMapping(result.object, rows, workspaceCurrency), timestampTimezoneConfirmed: false }, settings?.timezone);
      } catch (error) {
        aiError = error instanceof Error ? error.message : "AI mapping unavailable";
        mapping = undefined;
      }
    }
    if (mapping && !workbook && typeof supplied !== "string" && !mapping.numericConvention) mapping = { ...mapping, numericConvention: provenNumericConvention(rows, mapping) };
    if (mapping && workbookScope) mapping = { ...mapping, workbookScope };
    let accounts, choices;
    if (mapping) {
      try {
        ({ mapping, accounts, choices } = await fileAccounts(context.supabase, workspaceId, rows, mapping, workbook ? null : statementIban(file.name, bytes), typeof supplied !== "string"));
        preview = previewImport(rows, mapping);
      }
      catch (error) { previewError = error instanceof Error ? error.message : "Review the source mapping"; }
    }
    return new Response(JSON.stringify({
      headers,
      format: detectStatementFormat(rows) ?? null,
      interpretation: typeof supplied === "string" ? "reviewed" : knownMapping ? "known" : mapping ? "proposed" : "manual",
      suggestedAccountName,
      locale: context.workspace.locale,
      ...(workbook ? { workbook: { inventory: workbook.inventory }, workbookScope } : {}),
      accounts, choices,
      sample: rows.slice(0, 5),
      mapping: mapping ?? null,
      ...(mapping ? {} : { draft: { ...draftMapping(rows, suggestedAccountName, workspaceCurrency), ...(workbookScope ? { workbookScope } : {}) } }),
      preview: preview ?? null,
      ...(previewError ? { previewError } : {}),
      ...(aiError ? { aiError } : {}),
    }, (_key, value) => typeof value === "bigint" ? value.toString() : value), { headers: { "Content-Type": "application/json" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not inspect file" }, { status: 400 });
  }
}
