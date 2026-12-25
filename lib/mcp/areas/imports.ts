import { z } from "zod";
import { enableBankingConfigured } from "@/lib/bank/enable-banking";
import { startBankSync } from "@/lib/bank/start-sync";
import { jsonObject } from "@/lib/database";
import { confirmImport, readStatement } from "@/lib/import/confirm";
import { friendlyAccountName, mappingSchema, NO_TRANSACTIONS, previewImport, proposeAccountRoutes, proposeStatementTimezones, provenNumericConvention, workbookScopeSchema } from "@/lib/import/csv";
import { inspectExcel } from "@/lib/import/excel";
import { fileAccounts } from "@/lib/import/destination";
import { proposeKnownStatementMapping } from "@/lib/import/propose";
import { controlImport } from "@/lib/import/control";
import { decideImportRow } from "@/lib/import/decide-row";
import { findWaitingRepeats } from "@/lib/import/repeats";
import { undoImport } from "@/lib/import/undo";
import { scalableConfigured } from "@/lib/scalable/server";
import { syncScalable } from "@/lib/scalable/sync";
import { listTool, writeTool, type McpArea, type McpContext } from "../registry";
import { byName, checked, done, found, id, listInput, noInput, page } from "../support";

const MAX_BYTES = 10_000_000;
const file = {
  filename: z.string().trim().min(1).max(200).regex(/\.(csv|xlsx)$/i, "Only .csv and .xlsx files"),
  text: z.string().max(MAX_BYTES).optional().describe("The CSV as text"),
  base64: z.base64().max(Math.ceil(MAX_BYTES / 3) * 4).optional().describe("The file as base64; needed for .xlsx"),
};
const mapping = mappingSchema.describe("How the columns map, as returned by imports_inspect and corrected where needed");

function bytesOf(input: { text?: string; base64?: string }) {
  if ((input.text === undefined) === (input.base64 === undefined)) throw new Error("Give the file as text or as base64");
  const bytes = input.text === undefined ? Buffer.from(input.base64 ?? "", "base64") : Buffer.from(input.text, "utf8");
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error("The file must hold something and stay under 10 MB");
  return bytes;
}

const importOf = async ({ supabase, workspace }: McpContext, importId: string) =>
  found(await supabase.from("imports").select("id, filename, status").eq("workspace_id", workspace.id).eq("id", importId).maybeSingle(), "Import");

export const imports: McpArea = {
  imports_inspect: listTool({ description: "Read a bank statement without importing it: its columns, a proposed mapping and a preview. For .xlsx the first call lists the sheets; call again with workbook_scope", scopes: ["imports"],
    input: z.object({ ...file, mapping: mapping.optional(), workbook_scope: workbookScopeSchema.optional() }).strict(),
    run: async (input, context) => {
      const bytes = bytesOf(input), scope = input.workbook_scope ?? input.mapping?.workbookScope;
      if (/\.xlsx$/i.test(input.filename) && !scope) return { needs: "workbook_scope", workbook: (await inspectExcel(new Uint8Array(bytes).buffer)).inventory };
      const { read, workbookScope, iban } = readStatement(input.filename, bytes, scope), rows = await read(), [first] = rows;
      if (!first) throw new Error(NO_TRANSACTIONS);
      const name = friendlyAccountName(input.filename), known = input.mapping ? proposeAccountRoutes(rows, input.mapping) : proposeKnownStatementMapping(rows, name, context.workspace.display_currency);
      const columns = Object.keys(first).filter(header => !header.startsWith("__moneo_csv_"));
      if (!known) return { needs: "mapping", columns, sample: rows.slice(0, 5), suggested_account_name: name };
      const zoned = proposeStatementTimezones(rows, known, context.settings.timezone);
      const proposed = { ...zoned, ...(!workbookScope && !zoned.numericConvention ? { numericConvention: provenNumericConvention(rows, zoned) } : {}), ...(workbookScope ? { workbookScope } : {}) };
      const { mapping: routed, accounts } = await fileAccounts(context.supabase, context.workspace.id, rows, proposed, iban, !input.mapping), preview = previewImport(rows, routed);
      return { mapping: jsonObject.parse(JSON.parse(JSON.stringify(routed))), accounts, preview: { ...jsonObject.parse(JSON.parse(JSON.stringify(preview, (_key, value) => typeof value === "bigint" ? value.toString() : value))), }, columns, rows: rows.length };
    } }),
  imports_start: writeTool({ description: "Import a bank statement. Duplicates are matched, unclear rows wait for review. Follow it with imports_status", input: z.object({ ...file, mapping }).strict(), scopes: ["imports"],
    plan: async (input, context) => {
      const bytes = bytesOf(input);
      return { title: `Import ${input.filename}`, detail: `Into ${input.mapping.accountName}`, href: "/import",
        run: async () => { const { importId, status } = await confirmImport(context, input.filename, bytes, input.mapping); return { data: { import_id: importId, status }, undo: [{ tool: "imports_undo", input: { import_id: importId } }] }; } };
    } }),
  imports_review_rows: listTool({ description: "Statement rows waiting for a decision", input: listInput.extend({ import_id: id }), scopes: ["imports"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("source_transactions").select("id, row_number, original_row, normalized_row, status").eq("workspace_id", workspace.id).eq("import_id", input.import_id).eq("status", "review").order("row_number").range(from, to));
      return { rows, nextCursor };
    } }),
  imports_decide_row: writeTool({ description: "Accept or reject a statement row waiting for review", input: z.object({ import_id: id, row_id: id, decision: z.enum(["accept", "reject"]) }).strict(), scopes: ["imports", "transactions"],
    plan: async (input, context) => {
      const { filename } = await importOf(context, input.import_id);
      const row = found(await context.supabase.from("source_transactions").select("id, row_number, status, normalized_row").eq("workspace_id", context.workspace.id).eq("import_id", input.import_id).eq("id", input.row_id).maybeSingle(), "Row");
      return { title: `${input.decision === "accept" ? "Accept" : "Reject"} row ${row.row_number} of ${filename}`, href: `/import/${input.import_id}/review`,
        run: async () => {
          done(await decideImportRow(context, input.import_id, row, { sourceId: row.id, action: input.decision }));
          const decision = await context.supabase.from("import_row_decisions").select("id").eq("workspace_id", context.workspace.id).eq("source_id", row.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
          return decision.data ? { undo: [{ rpc: "undo_import_row_decision", args: { p_decision_id: decision.data.id } }] } : {};
        } };
    } }),
  imports_skip_repeats: writeTool({ description: "Reject every waiting row that only repeats a transaction Moneo already has", input: noInput, scopes: ["imports", "transactions"],
    plan: async (_input, { supabase, workspace }) => {
      const repeats = await findWaitingRepeats(supabase, workspace.id);
      if (!repeats.length) throw new Error("No waiting row repeats a transaction");
      return { title: `Skip ${repeats.length} repeated statement ${repeats.length === 1 ? "row" : "rows"}`, href: "/import",
        run: async () => {
          for (const { sourceId } of repeats) done(await supabase.rpc("resolve_normalized_import_review", { p_source_id: sourceId, p_action: "reject" }));
          return { data: { skipped: repeats.length } };
        } };
    } }),
  imports_control: writeTool({ description: "Stop an import that is running, or retry one that failed or was stopped", input: z.object({ import_id: id, action: z.enum(["cancel", "resume"]) }).strict(), scopes: ["imports"],
    plan: async (input, context) => {
      const { filename, status } = await importOf(context, input.import_id), allowed = input.action === "cancel" ? ["pending", "queued", "running"] : ["failed", "canceled"];
      if (!allowed.includes(status)) throw new Error(`This import is ${status}, so there is nothing to ${input.action}`);
      return { title: `${input.action === "cancel" ? "Stop" : "Retry"} the import of ${filename}`, href: "/import",
        run: async requestId => {
          const result = await controlImport(context, input.import_id, input.action, requestId);
          if ("error" in result) throw new Error(result.error);
          return {};
        } };
    } }),
  imports_undo: writeTool({ description: "Undo a whole import: removes the transactions and balances only it added", input: z.object({ import_id: id }).strict(), scopes: ["imports", "transactions"], destructive: true,
    plan: async ({ import_id }, context) => {
      const { filename, status } = await importOf(context, import_id);
      if (status !== "completed") throw new Error(status === "undone" ? "This import was already undone" : status === "failed" ? "A failed import has nothing to undo" : "This import is still running. Check imports_status and try again");
      const preview = z.object({ deletable_transactions: z.number(), deletable_balances: z.number(), blockers: z.array(z.string()), safe: z.boolean() }).parse(checked(await context.supabase.rpc("preview_import_undo", { p_import_id: import_id })));
      if (!preview.safe) throw new Error(`This import cannot be undone: ${preview.blockers.join("; ")}`);
      return { title: `Undo the import of ${filename}`, detail: `Removes ${preview.deletable_transactions} transactions`, href: "/import",
        run: async () => { await undoImport(context, import_id, { transactions: preview.deletable_transactions, balances: preview.deletable_balances }); return {}; } };
    } }),
};

export const sync: McpArea = {
  sync_status: listTool({ description: "Connected banks and Scalable: when each last synced and whether it needs the owner", input: noInput, scopes: ["accounts"],
    run: async (_input, { supabase, workspace }) => {
      const [banks, scalable] = await Promise.all([supabase.from("bank_connections").select("id, name:aspsp_name, status, last_synced_at, sync_started_at, last_error, valid_until").eq("workspace_id", workspace.id).order("created_at"),
        supabase.from("scalable_connections").select("id, status, last_synced_at, last_error").eq("workspace_id", workspace.id).order("created_at")]);
      return { banks: checked(banks), scalable: checked(scalable) };
    } }),
  sync_start: writeTool({ description: "Fetch new data from one connected bank or from Scalable. Banks allow only a few automatic fetches a day, so an account synced recently is skipped", input: z.object({ connection: byName.describe("A bank's name, a connection id, or Scalable") }).strict(), scopes: ["accounts", "transactions"],
    plan: async ({ connection }, context) => {
      const { supabase, workspace } = context, word = connection.toLocaleLowerCase("en"), columns = "id, status, last_synced_at" as const;
      const [banks, scalable] = await Promise.all([supabase.from("bank_connections").select(`${columns}, name:aspsp_name`).eq("workspace_id", workspace.id), supabase.from("scalable_connections").select(columns).eq("workspace_id", workspace.id)]);
      const all = [...checked(banks).map(row => ({ ...row, bank: true })), ...checked(scalable).map(row => ({ ...row, name: "Scalable", bank: false }))];
      const [match, ...others] = all.filter(row => row.id === connection || row.name.toLocaleLowerCase("en") === word);
      if (!match || others.length) throw new Error(match ? "Several connections have this name; use the id" : `Nothing called "${connection}" is connected`);
      if (match.status !== "active") throw new Error(`${match.name} needs to be connected again in Moneo`);
      if (match.last_synced_at && Date.now() - Date.parse(match.last_synced_at) < 60_000) throw new Error(`${match.name} synced less than a minute ago`);
      return { title: `Sync ${match.name}`, href: "/money/accounts",
        run: async () => {
          if (!match.bank) {
            if (!scalableConfigured()) throw new Error("Scalable is not set up in Moneo");
            await syncScalable(match.id, workspace.id);
            return { data: { status: "synced" } };
          }
          if (!await enableBankingConfigured()) throw new Error("Bank sync is not set up in Moneo");
          if (!await startBankSync(match.id, workspace.id)) throw new Error("A sync is already running");
          return { data: { status: "started" } };
        } };
    } }),
};
