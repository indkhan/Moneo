import { z } from "zod";
import { enableBankingConfigured } from "@/lib/bank/enable-banking";
import { startBankSync } from "@/lib/bank/accounts";
import { jsonObject, type Database, type Json } from "@/lib/database";
import { confirmImport, readStatement, controlImport, decideImportRow, undoImport } from "@/lib/import/confirm";
import { friendlyAccountName, inspectExcel, mappingSchema, NO_TRANSACTIONS, previewImport, proposeAccountRoutes, proposeStatementTimezones, provenNumericConvention, workbookScopeSchema } from "@/lib/import/csv";
import { fileAccounts, proposeKnownStatementMapping, findWaitingRepeats, stableId } from "@/lib/import/propose";
import { scalableConfigured } from "@/lib/scalable/server";
import { syncScalable } from "@/lib/scalable/sync";
import { listTool, writeTool, type McpArea, type McpContext, byName, checked, done, found, id, listInput, noInput, page, undoActivity, type UndoStep, categoryOf, insertedOnce, merchantOf, version, versionsOf, today, amount, changed, currency, given, minor, money } from "@/lib/mcp/run";
import { decideProposals } from "@/lib/ai/agent-apply";
import { loadFindings } from "@/lib/ai/findings";
import { openStandaloneProposals } from "@/lib/ai/open-proposals";
import { loadAttention } from "@/lib/attention";
import { listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { MEANING_LABELS } from "@/lib/organize/meaning-labels";
import { answerMeaning, meaningQuestions } from "@/lib/questions";
import { TRADE_KINDS } from "@/lib/scalable/orders";
import { organizationDescriptionKey } from "@/lib/import/organization";
import { setMemory } from "@/lib/organize/load";
import { containingText } from "@/lib/like-pattern";
import { cardGuide, checkedCard, pageScriptErrors } from "@/lib/ai/artifact-agent";
import { artifactQueriesSchema, checkQueries, runArtifactQueries } from "@/lib/ai/artifact-data";
import { cardParamsSchema, suggestedCellsSchema } from "@/lib/cards/render";
import { PRESET_NAMES } from "@/lib/cards/presets";
import { cardSection, cardOfSection, type Customization } from "@/lib/customize/layout";
import { customizeReadInput, customizeTools, type CustomizeRun } from "@/lib/ai/customize-tools";
import { applyChanges, type Change, changesSchema } from "@/lib/customize/apply";
import { cardNames, changeStored, listVersions, readStored, restoreVersion } from "@/lib/customize/store";
import { defaultInsightPreferences, insightPreferencesSchema } from "@/lib/finance/insights";
import { formatInputAmount } from "@/lib/finance/format";
import { settingsSchema } from "@/lib/settings";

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

export const inbox: McpArea = {
  inbox_list: listTool({ description: "What waits for the owner: suggested changes, questions about incoming money, what Moneo noticed, paybacks to confirm and failed or unfinished work. Only the owner confirms paybacks and trades, in Moneo", input: noInput, scopes: ["accounts", "transactions", "planning"],
    run: async (_input, { supabase, workspace }) => {
      const [cards, questions, { findings }, paybacks, attention] = await Promise.all([openStandaloneProposals(supabase, workspace.id), meaningQuestions({ supabase, workspace }), loadFindings(supabase, workspace.id), listSharedPaybackReviews(supabase, workspace.id, { openOnly: true }), loadAttention(supabase, workspace.id)]);
      return { suggestions: cards.map(({ id, kind, title, detail, status }) => ({ id, kind, title, detail, status })), questions: questions.map(({ key, title, detail, options, payments }) => ({ key, title, detail, answers: options.map(option => option.value), payments })), findings, paybacks, attention: attention.map(({ id, title, detail, href, dismissible }) => ({ ...(dismissible ? { id } : {}), title, detail, link: href })), link: "/inbox" };
    } }),
  inbox_answer: writeTool({ description: "Answer a question from inbox_list. The answer covers all its payments and later ones from the same payee", input: z.object({ key: z.string().startsWith("meaning:").max(100), answer: z.enum(["earned", "back", "neither"]) }).strict(), scopes: ["transactions"], needs: "write",
    plan: async (input, context) => {
      const question = (await meaningQuestions(context)).find(item => item.key === input.key);
      if (!question) throw new Error("This question was already answered");
      return { title: `${question.title}: ${MEANING_LABELS[input.answer]}`, detail: question.detail, href: "/inbox",
        run: async () => {
          const { undo, applied } = await answerMeaning(context, input.key, input.answer);
          return { data: { payments: applied }, undo: [undo.kind === "payee" ? { rpc: "undo_payee_answer", args: { p_answer: undo.answer } }
            : { rpc: "undo_transaction_correction", args: { p_event_id: undo.event, p_expected_version: undo.version } }] };
        } };
    } }),
  inbox_decide: writeTool({ description: "Accept or dismiss a suggestion or finding from inbox_list, or dismiss a failed item that has an id", input: z.object({ id, decision: z.enum(["accept", "dismiss"]) }).strict(), scopes: ["accounts", "transactions", "planning"], needs: "write",
    plan: async (input, context) => {
      const notice = (await loadAttention(context.supabase, context.workspace.id)).find(item => item.id === input.id && item.dismissible);
      if (notice) {
        if (input.decision === "accept") throw new Error("This can only be dismissed");
        return { title: `Dismiss: ${notice.title}`, href: "/inbox", run: async () => { done(await context.supabase.rpc("dismiss_attention_item", { p_kind: notice.kind, p_id: notice.id })); return {}; } };
      }
      const card = found(await context.supabase.from("agent_proposals").select("title, kind, status").eq("workspace_id", context.workspace.id).eq("id", input.id).maybeSingle(), "Suggestion");
      if (TRADE_KINDS.includes(card.kind)) throw new Error("Only the owner can decide a trade, in Moneo");
      if (card.status !== "proposed" && card.status !== "failed") throw new Error("This was already decided");
      return { title: `${input.decision === "accept" ? "Accept" : "Dismiss"}: ${card.title}`, href: "/inbox",
        run: async () => {
          const [outcome] = await decideProposals(context, [input.id], input.decision === "accept" ? "accept" : "reject");
          if (!outcome || outcome.error || outcome.status === "unchanged") throw new Error(outcome?.error ?? "This was already decided");
          return { data: { status: outcome.status } };
        } };
    } }),
};
export const history: McpArea = {
  history_list: listTool({ description: "Changes made by connected agents, newest first, and whether each can be undone", input: listInput, scopes: [],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("mcp_activity").select("id, tool, summary, status, href, undo, created_at, connection:mcp_connections(name)").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).order("id").range(from, to));
      return { changes: rows.map(({ undo, connection, href, ...row }) => ({ ...row, link: href, connection: connection.name, can_undo: row.status === "done" && undo !== null })), nextCursor };
    } }),
  history_undo: writeTool({ description: "Undo a change from history_list. Refused when the record changed since", input: z.object({ activity_id: id }).strict(), scopes: [], destructive: true,
    plan: async ({ activity_id }, context) => {
      const entry = found(await context.supabase.from("mcp_activity").select("summary, status, undo, href").eq("workspace_id", context.workspace.id).eq("id", activity_id).maybeSingle(), "Change");
      if (entry.status !== "done" || !entry.undo) throw new Error(entry.status === "undone" ? "This change was already undone" : "This change cannot be undone");
      return { title: `Undo: ${entry.summary}`, href: entry.href ?? undefined, run: async () => { await undoActivity(context, activity_id); return {}; } };
    } }),
};

const labelTarget = { category: byName.optional(), merchant: byName.optional() };
export const organize: McpArea = {
  categories_list: listTool({ description: "All categories", input: listInput, scopes: ["transactions"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("categories").select("id, name").eq("workspace_id", workspace.id).order("name").order("id").range(from, to));
      return { categories: rows, nextCursor };
    } }),
  categories_create: writeTool({ description: "Add a category", input: z.object({ name: z.string().trim().min(1).max(100) }).strict(), scopes: ["transactions"],
    plan: async ({ name }, { supabase, workspace }) => ({ title: `Add the category ${name}`, href: "/plan/spending",
      run: async requestId => {
        insertedOnce(await supabase.from("categories").insert({ id: requestId, workspace_id: workspace.id, name }), `There is already a category called ${name}`);
        return { data: { category_id: requestId, name } };
      } }) }),
  merchants_list: listTool({ description: "All merchants. A new one is created by naming it in transactions_edit", input: listInput.extend({ text: z.string().trim().min(1).max(100).optional() }), scopes: ["transactions"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => {
        const query = supabase.from("merchants").select("id, name").eq("workspace_id", workspace.id);
        return (input.text ? query.ilike("name", containingText(input.text)) : query).order("name").order("id").range(from, to);
      });
      return { merchants: rows, nextCursor };
    } }),
  rules_list: listTool({ description: "Rules that label new transactions by their description", input: listInput, scopes: ["transactions"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("organization_rules").select("id, description_key, category_id, merchant_id, enabled, version").eq("workspace_id", workspace.id).order("description_key").range(from, to));
      return { rules: rows, nextCursor };
    } }),
  rules_save: writeTool({ description: "Create or change the rule for a payment description, or switch it off. New transactions with that description get the category or merchant", scopes: ["transactions"],
    input: z.object({ description: z.string().trim().min(3).max(1000).describe("The bank's description, or a rule's description_key"), ...labelTarget, enabled: z.boolean().default(true), version: version.default(0).describe("The rule's version, or 0 for a new rule") }).strict(),
    plan: async (input, context) => {
      const { supabase, workspace } = context, exact = await supabase.from("organization_rules").select("description_key").eq("workspace_id", workspace.id).eq("description_key", input.description).maybeSingle();
      if (exact.error) throw new Error(exact.error.message);
      const key = exact.data?.description_key ?? organizationDescriptionKey(input.description);
      if (key.length < 3) throw new Error("This description is too general for a rule");
      const before = await supabase.from("organization_rules").select("category_id, merchant_id, enabled, version").eq("workspace_id", workspace.id).eq("description_key", key).maybeSingle();
      if (before.error) throw new Error(before.error.message);
      const [category, merchant] = await Promise.all([input.category ? categoryOf(context, input.category) : null, input.merchant ? merchantOf(context, input.merchant) : null]);
      const target = { p_category: category?.id ?? (input.merchant ? null : before.data?.category_id ?? null), p_merchant: merchant?.id ?? (input.category ? null : before.data?.merchant_id ?? null) };
      if (!target.p_category && !target.p_merchant) throw new Error("Give the rule a category or a merchant");
      const same = { p_workspace: workspace.id, p_key: key };
      return { title: `${input.enabled ? "Rule" : "Switch off the rule"} for ${key}`, detail: [category?.name, merchant?.name].filter(Boolean).join(" · "), href: "/money/organization",
        run: async () => {
          const saved = z.object({ version: z.number() }).parse(checked(await supabase.rpc("save_organization_rule", { ...same, ...target, p_enabled: input.enabled, p_expected_version: input.version })));
          const undo: UndoStep = { rpc: "save_organization_rule", args: { ...same, p_category: before.data ? before.data.category_id : target.p_category, p_merchant: before.data ? before.data.merchant_id : target.p_merchant, p_enabled: before.data?.enabled ?? false, p_expected_version: saved.version } };
          return { data: { description_key: key, version: saved.version }, undo: [undo] };
        } };
    } }),
  payees_label: writeTool({ description: "Say what a payee is (identityId from organize_review). Applies to its unlabelled and AI-labelled payments and to future ones", scopes: ["transactions"],
    input: z.object({ payee_id: id, ...labelTarget, purpose: z.string().trim().min(1).max(200).optional() }).strict(),
    plan: async (input, context) => {
      const payee = found(await context.supabase.from("organize_identities").select("display_name").eq("workspace_id", context.workspace.id).eq("id", input.payee_id).maybeSingle(), "Payee");
      const [category, merchant] = await Promise.all([input.category ? categoryOf(context, input.category) : null, input.merchant ? merchantOf(context, input.merchant) : null]);
      if (!category && !merchant && !input.purpose) throw new Error("Give a category, merchant or purpose");
      return { title: `Label ${payee.display_name} as ${[category?.name, merchant?.name, input.purpose].filter(Boolean).join(" · ")}`, detail: "Past and future payments", href: "/money/organize?tab=memory",
        run: async () => {
          const saved = await setMemory(context.supabase, { identityId: input.payee_id, categoryId: category?.id ?? null, merchantId: merchant?.id ?? null, purpose: input.purpose ?? null, applyToExisting: true });
          const batch = saved.batchId ? checked(await context.supabase.from("transaction_batches").select("selection").eq("workspace_id", context.workspace.id).eq("id", saved.batchId).single()) : null;
          const ids = batch ? z.array(z.object({ id })).parse(batch.selection).map(row => row.id) : [];
          const undo: UndoStep[] = [...(saved.batchId ? [{ rpc: "undo_transaction_batch" as const, args: { p_batch_id: saved.batchId, p_rows: await versionsOf(context, ids) } }] : []), { rpc: "remove_organize_memory", args: { p_memory: saved.memoryId } }];
          return { data: { memory_id: saved.memoryId, transactions_labelled: saved.applied }, undo };
        } };
    } }),
};

const title = z.string().trim().min(1).max(120);
const link = (artifactId: string) => `/ai/library/${artifactId}`;
const artifactOf = async ({ supabase, workspace }: McpContext, artifactId: string) => found(await supabase.from("artifacts").select("id, title, deleted_at").eq("workspace_id", workspace.id).eq("id", artifactId).maybeSingle(), "Library page");
const pageOf = async ({ supabase, workspace }: McpContext, artifactId: string, version?: number) => {
  const pages = supabase.from("artifact_versions").select("version, html, queries").eq("workspace_id", workspace.id).eq("artifact_id", artifactId);
  const saved = await (version === undefined ? pages : pages.eq("version", version)).order("version", { ascending: false }).limit(1).maybeSingle();
  done(saved);
  return saved.data;
};
async function savePage({ supabase, workspace }: McpContext, artifactId: string, from: number, content: { html: string; queries: Json; prompt: string }, requestId: string) {
  const saved = await supabase.from("artifact_versions").insert({ id: requestId, workspace_id: workspace.id, artifact_id: artifactId, version: from + 1, prompt: content.prompt, html: content.html, queries: content.queries });
  insertedOnce(saved, "The page changed meanwhile; read it again first");
  done(await supabase.from("artifacts").update({ updated_at: new Date().toISOString() }).eq("workspace_id", workspace.id).eq("id", artifactId));
  return { data: { page_id: artifactId, version: from + 1 }, ...(from ? { undo: [{ tool: "library_edit", input: { page_id: artifactId, restore_page_version: from } }] } : {}) };
}
async function createArtifact({ supabase, workspace }: McpContext, artifactId: string, name: string) {
  insertedOnce(await supabase.from("artifacts").insert({ id: artifactId, workspace_id: workspace.id, title: name }));
  insertedOnce(await supabase.from("conversations").insert({ id: stableId(`${artifactId}:chat`), workspace_id: workspace.id, title: name, artifact_id: artifactId }));
}
const CARD_VERSION = "version, title, kind, preset, source, compiled, queries, params, suggested_w, suggested_h";
type CardVersion = Omit<Database["public"]["Tables"]["artifact_card_versions"]["Insert"], "id" | "workspace_id" | "card_id" | "version" | "prompt">;
const cardOf = async ({ supabase, workspace }: McpContext, cardId: string) => found(await supabase.from("artifact_cards").select("id, artifact_id, title, published_version, deleted_at").eq("workspace_id", workspace.id).eq("id", cardId).maybeSingle(), "Card");
const cardVersionOf = async ({ supabase, workspace }: McpContext, cardId: string, version?: number) => {
  const versions = supabase.from("artifact_card_versions").select(CARD_VERSION).eq("workspace_id", workspace.id).eq("card_id", cardId);
  return found(await (version === undefined ? versions : versions.eq("version", version)).order("version", { ascending: false }).limit(1).maybeSingle(), "Card version");
};
async function saveCardVersion({ supabase, workspace }: McpContext, card: { id: string; published_version: number | null }, version: number, content: CardVersion, prompt: string, requestId: string) {
  insertedOnce(await supabase.from("artifact_card_versions").insert({ id: requestId, workspace_id: workspace.id, card_id: card.id, version, prompt, ...content }), "The card changed meanwhile; read it again first");
  if (card.published_version !== null) done(await supabase.rpc("publish_home_card", { p_card_id: card.id, p_target_version: version, p_expected_published: card.published_version }));
}
export const library: McpArea = {
  library_list: listTool({ description: "The Library: saved interactive pages about the owner's money", input: listInput, scopes: [],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("artifacts").select("id, title, created_at, updated_at").eq("workspace_id", workspace.id).is("deleted_at", null).order("updated_at", { ascending: false }).order("id").range(from, to));
      return { pages: rows, nextCursor };
    } }),
  library_read: listTool({ description: "One Library page: its content with HTML and queries, its cards with their code, and, with with_data, what the page's queries return now", input: z.object({ page_id: id, with_data: z.boolean().default(false) }).strict(), scopes: ["accounts", "transactions", "planning"],
    run: async (input, context) => {
      const { supabase, workspace } = context, [artifact, saved, cards] = await Promise.all([artifactOf(context, input.page_id), pageOf(context, input.page_id),
        supabase.from("artifact_cards").select("id, title, artifact_card_versions(version, kind, preset, source, queries, params)").eq("workspace_id", workspace.id).eq("artifact_id", input.page_id).is("deleted_at", null)
          .order("created_at").order("version", { referencedTable: "artifact_card_versions", ascending: false }).limit(1, { referencedTable: "artifact_card_versions" })]);
      return { title: artifact.title, page: saved, cards: checked(cards).map(({ artifact_card_versions: [latest], ...card }) => ({ ...card, section: cardSection(card.id), ...latest })), ...(saved && input.with_data ? { data: await runArtifactQueries(artifactQueriesSchema.parse(saved.queries), context, today(context)) } : {}) };
    } }),
  library_save_page: writeTool({ description: "Create a Library page, or save a new version of one. The HTML is one self-contained page that reads its numbers from window.MONEO_DATA, keyed by query name, and must not hard-code amounts. No network, storage or links; /artifact-lib/echarts.min.js is available. Dates in queries take tokens such as @month_start or @days_ago:30",
    input: z.object({ page_id: id.optional().describe("Leave out to create one"), page_version: z.number().int().min(0).default(0).describe("The page version you read, or 0 when it has none"), title, html: z.string().min(1).max(200_000), queries: artifactQueriesSchema }).strict(), scopes: ["accounts", "transactions", "planning"],
    plan: async (input, context) => {
      const errors = [...checkQueries(input.queries, today(context)), ...pageScriptErrors(input.html)];
      if (errors.length) throw new Error(errors.join("; "));
      if (input.page_id) await artifactOf(context, input.page_id);
      return { title: `${input.page_id ? "Change" : "Create"} the page ${input.title}`,
        run: async requestId => {
          const artifactId = input.page_id ?? requestId, content = { html: input.html, queries: input.queries as Json, prompt: `Saved by ${context.connection.name}` };
          if (!input.page_id) {
            await createArtifact(context, artifactId, input.title);
            return { ...await savePage(context, artifactId, 0, content, requestId), href: link(artifactId), undo: [{ tool: "library_edit", input: { page_id: artifactId, deleted: true } }] };
          }
          const current = await pageOf(context, artifactId);
          if ((current?.version ?? 0) !== input.page_version) throw new Error("The page changed meanwhile; read it again first");
          return { ...await savePage(context, artifactId, input.page_version, content, requestId), href: link(artifactId) };
        } };
    } }),
  library_card_guide: listTool({ description: "How to make a card with library_save_card: the ready shapes, the queries a card can read, and how to write one in code. Read it first", input: noInput, scopes: [], run: async () => cardGuide() }),
  library_save_card: writeTool({ description: "Make a small live card, or change one, from a ready shape (preset and config) or your own code (source). It is checked against the owner's live data. Put it on a page with customize_change: place its section",
    input: z.object({ card_id: id.optional().describe("Leave out to make a new card"), version: z.number().int().min(1).optional().describe("The card version you read; needed with card_id"), title: z.string().trim().min(1).max(80), queries: artifactQueriesSchema, params: cardParamsSchema.default([]),
      preset: z.enum(PRESET_NAMES).optional(), config: z.record(z.string(), z.unknown()).default({}), source: z.string().min(1).max(60_000).optional(), size: suggestedCellsSchema.optional(), fixed_dates: z.boolean().default(false).describe("The owner asked for a period that never moves") }).strict(), scopes: ["accounts", "transactions", "planning"],
    plan: async (input, context) => {
      if ((input.preset === undefined) === (input.source === undefined)) throw new Error("Give either preset with config, or source");
      const { supabase, workspace } = context, card = input.card_id ? await cardOf(context, input.card_id) : null, before = card && await cardVersionOf(context, card.id);
      if (before && before.version !== input.version) throw new Error("The card changed since this version. Read it again first");
      const design = { queries: input.queries, params: input.params, fixedDates: input.fixed_dates };
      const made = await checkedCard(context, input.preset ? { ...design, preset: input.preset, config: input.config } : { ...design, source: input.source ?? "" });
      if ("errors" in made) throw new Error(made.errors.join("; "));
      const size = input.size ?? (before?.suggested_w && before.suggested_h ? { w: before.suggested_w, h: before.suggested_h } : made.suggested);
      const content = { title: input.title, kind: input.preset ? "preset" : "code", preset: input.preset ?? null, source: made.source, compiled: made.compiled, queries: input.queries as Json, params: input.params as Json, suggested_w: size.w, suggested_h: size.h };
      return { title: `${card ? "Change" : "Make"} the card ${input.title}`,
        run: async requestId => {
          const prompt = `Saved by ${context.connection.name}`, cardId = card?.id ?? requestId, artifactId = card?.artifact_id ?? stableId(`${requestId}:artifact`), version = (before?.version ?? 0) + 1;
          if (!card) {
            await createArtifact(context, artifactId, input.title);
            insertedOnce(await supabase.from("artifact_cards").insert({ id: cardId, workspace_id: workspace.id, artifact_id: artifactId, title: input.title }));
          }
          await saveCardVersion(context, card ?? { id: cardId, published_version: null }, version, content, prompt, requestId);
          return { data: { card_id: cardId, page_id: artifactId, section: cardSection(cardId), version, ...(made.hidden.length ? { hidden: made.hidden } : {}) }, href: link(artifactId),
            undo: [before ? { tool: "library_edit_card", input: { card_id: cardId, restore_version: before.version } } : { tool: "library_edit", input: { page_id: artifactId, deleted: true } }] };
        } };
    } }),
  library_edit_card: writeTool({ description: "Delete a card, bring it back, or go back to an earlier version of it", input: z.object({ card_id: id, deleted: z.boolean().optional(), restore_version: z.number().int().min(1).optional() }).strict(), scopes: ["accounts", "transactions", "planning"], destructive: true,
    plan: async (input, context) => {
      if ((input.deleted === undefined) === (input.restore_version === undefined)) throw new Error("Give either deleted or restore_version");
      const { supabase, workspace } = context, card = await cardOf(context, input.card_id), current = await cardVersionOf(context, card.id);
      if (input.restore_version !== undefined) {
        const { version, ...content } = await cardVersionOf(context, card.id, input.restore_version);
        return { title: `Restore version ${version} of the card ${card.title}`, href: link(card.artifact_id),
          run: async requestId => {
            await saveCardVersion(context, card, current.version + 1, content, `Restored version ${version}`, requestId);
            return { data: { card_id: card.id, version: current.version + 1 }, undo: [{ tool: "library_edit_card", input: { card_id: card.id, restore_version: current.version } }] };
          } };
      }
      return { title: `${input.deleted ? "Delete" : "Bring back"} the card ${card.title}`, href: link(card.artifact_id),
        run: async () => {
          checked(await supabase.from("artifact_cards").update({ deleted_at: input.deleted ? new Date().toISOString() : null }).eq("workspace_id", workspace.id).eq("id", card.id).select("id").single());
          return { undo: [{ tool: "library_edit_card", input: { card_id: card.id, deleted: card.deleted_at !== null } }] };
        } };
    } }),
  library_edit: writeTool({ description: "Rename a Library page, delete it, bring it back, or go back to an earlier version", input: z.object({ page_id: id, title: title.optional(), deleted: z.boolean().optional(), restore_page_version: z.number().int().min(1).optional().describe("On its own, without title or deleted") }).strict(), scopes: ["accounts", "transactions", "planning"], destructive: true,
    plan: async (input, context) => {
      const { supabase, workspace } = context, before = await artifactOf(context, input.page_id);
      if (input.restore_page_version !== undefined) {
        if (input.title !== undefined || input.deleted !== undefined) throw new Error("Restore the page on its own");
        const version = input.restore_page_version, [old, current] = await Promise.all([pageOf(context, before.id, version), pageOf(context, before.id)]);
        if (!old || !current) throw new Error("This version was not found");
        return { title: `Restore version ${version} of ${before.title}`, href: link(before.id), run: requestId => savePage(context, before.id, current.version, { html: old.html, queries: old.queries, prompt: `Restored version ${version}` }, requestId) };
      }
      if (input.title === undefined && input.deleted === undefined) throw new Error("Say what to change");
      return { title: input.deleted === undefined ? `Rename ${before.title} to ${input.title}` : `${input.deleted ? "Delete" : "Bring back"} the page ${before.title}`, href: input.deleted ? "/ai/library" : link(before.id),
        run: async () => {
          checked(await supabase.from("artifacts").update({ ...(input.title === undefined ? {} : { title: input.title }), ...(input.deleted === undefined ? {} : { deleted_at: input.deleted ? new Date().toISOString() : null }) }).eq("workspace_id", workspace.id).eq("id", before.id).select("id").single());
          return { undo: [{ tool: "library_edit", input: { page_id: before.id, ...(input.title === undefined ? {} : { title: before.title }), ...(input.deleted === undefined ? {} : { deleted: before.deleted_at !== null }) } }] };
        } };
    } }),
};

const NO_CARD_BUILDER = "Place an existing card by its section, such as card:<id>. Make a new one with library_save_card; library_card_guide says how.";
const appearance = (context: McpContext): CustomizeRun => {
  const user = { id: context.workspace.owner_id } as Awaited<ReturnType<CustomizeRun["context"]>>["user"];
  return { context: async () => ({ ...context, user }), page: null, pointed: null };
};
async function checkedSummary(db: McpContext["supabase"], document: Customization, changes: readonly Change[]) {
  const names = await cardNames(db, changes.flatMap(change => "section" in change ? [change.section] : []));
  const nameOf = (section: string) => { const card = cardOfSection(section.toLowerCase()); return card ? names.get(cardSection(card)) : undefined; };
  if (changes.some(change => change.op === "place" && cardOfSection(change.section.toLowerCase()) && !nameOf(change.section))) throw new Error("There is no such card. See customize_read with topic cards");
  const { summary, errors } = applyChanges(document, changes, nameOf);
  if (errors.length) throw new Error(errors.join("; "));
  return summary;
}
export const customize: McpArea = {
  customize_read: listTool({ description: "How Moneo looks and is arranged, and what can change. layout: one page's sections, the sidebar and the owner's own pages; look: colors, fonts and spacing; cards: cards that can go on a page; history: earlier versions. Read the topic before changing it",
    input: customizeReadInput.extend({ page: z.string().trim().min(1).max(60).default("today").describe("A page id from topic layout") }), scopes: [],
    run: async (input, context) => {
      const { execute } = customizeTools(appearance(context)).customize_read;
      const answer = { ...z.record(z.string(), z.unknown()).parse(await execute?.(input, { toolCallId: "mcp", messages: [], context: {} })), ownerIsOn: undefined };
      if (input.topic === "cards") return { ...answer, guide: NO_CARD_BUILDER };
      return input.topic === "look" && !context.settings.ai_data_scopes.includes("transactions") ? { ...answer, categories: [] } : answer;
    } }),
  customize_change: writeTool({ description: "Change how Moneo looks or what is on screen: theme, colors, fonts, spacing, the sidebar, a page's sections and options, cards, or the owner's own pages. Give changes, applied together in order, or restore. It never touches financial data",
    input: z.object({ changes: changesSchema.optional(), restore: z.number().int().min(0).optional().describe("Go back to a version from topic history; 0 is the standard app"),
      version: z.number().int().min(0).optional().describe("The version you read. The change is refused if the app was customized since") }).strict(), scopes: [],
    plan: async ({ changes, restore, version }, { supabase }) => {
      if ((changes === undefined) === (restore === undefined)) throw new Error("Give either changes or restore");
      const before = await readStored(supabase);
      if (version !== undefined && version !== before.version) throw new Error("Moneo was customized since this version. Read it again first");
      const title = changes ? await checkedSummary(supabase, before.document, changes) : restore === 0 ? "Go back to the standard app" : `Go back to version ${restore}`;
      return { title: `Look: ${title}`, href: "/",
        run: async () => {
          const saved = changes ? await changeStored(supabase, changes, "ai") : { state: await restoreVersion(supabase, restore ?? 0, "ai"), notes: [], errors: [] };
          if (saved.errors.length) throw new Error(saved.errors.join("; "));
          const now = saved.state.version;
          if (now === before.version) return { data: { version: now, changed: false } };
          const earlier = (await listVersions(supabase)).find(item => item.version < now)?.version ?? 0;
          return { data: { version: now, ...(saved.notes.length ? { adjusted: saved.notes } : {}) }, undo: [{ tool: "customize_change", input: { restore: earlier, version: now } }] };
        } };
    } }),
};

const { timezone, locale, summary_cadence, summary_time, muted_insight_types } = settingsSchema.shape;
const changes = z.object({
  display_currency: currency.optional().describe("The currency totals are shown in"),
  timezone: timezone.unwrap().optional().describe("Such as Europe/Berlin"), locale: locale.unwrap().optional().describe("How dates and amounts are written, such as en-GB"),
  summary_cadence: summary_cadence.unwrap().optional(), summary_time: summary_time.unwrap().optional().describe("HH:MM"), muted_insight_types: muted_insight_types.unwrap().optional().describe("Kinds of findings Today never shows. Replaces the list"),
  insights: z.object({ important_only: z.boolean(), minimum_change: amount.describe("Smallest spending change worth showing"), minimum_change_currency: currency, upcoming_days: z.number().int().min(1).max(30), max_items: z.number().int().min(1).max(20) }).partial().strict().optional().describe("Which findings Today shows"),
}).strict();
async function insightsOf({ supabase, workspace }: McpContext) {
  const saved = await supabase.from("insight_preferences").select("important_only, minimum_change_minor::text, currency_code, upcoming_days, max_items").eq("workspace_id", workspace.id).maybeSingle();
  done(saved);
  return insightPreferencesSchema.parse(saved.data ?? defaultInsightPreferences(workspace.display_currency));
}
const NAMES: Record<keyof z.infer<typeof changes>, string> = { display_currency: "currency", timezone: "time zone", locale: "language and formats", summary_cadence: "summary", summary_time: "summary time", muted_insight_types: "muted findings", insights: "findings" };
export const settings: McpArea = {
  settings_read: listTool({ description: "The preferences settings_change can change: currency, time zone, formats, summaries and findings", input: noInput, scopes: [],
    run: async (_input, context) => {
      const { settings: saved, workspace } = context, { minimum_change_minor, currency_code, ...insights } = await insightsOf(context);
      return { display_currency: workspace.display_currency, timezone: saved.timezone, locale: saved.locale, summary_cadence: saved.summary_cadence, summary_time: saved.summary_time, muted_insight_types: saved.muted_insight_types,
        insights: { ...insights, minimum_change_minor, minimum_change_currency: currency_code } };
    } }),
  settings_change: writeTool({ description: "Change preferences from settings_read. Data sharing, AI models, keys and connections are only for the owner; for the look use customize_change", input: changes, scopes: [],
    plan: async (input, context) => {
      const { supabase, workspace, settings: saved } = context, { display_currency: shown, insights, ...preferences } = changed(input);
      const before = await insightsOf(context), code = insights?.minimum_change_currency ?? before.currency_code;
      if (shown) minor("0", shown);
      if (insights?.minimum_change_currency && !insights.minimum_change) throw new Error("Give minimum_change in that currency too");
      const relevance = insights && insightPreferencesSchema.parse({ ...before, ...given({ important_only: insights.important_only, upcoming_days: insights.upcoming_days, max_items: insights.max_items }), currency_code: code,
        ...(insights.minimum_change ? { minimum_change_minor: minor(insights.minimum_change, code).toString() } : {}) });
      return { title: `Change ${Object.keys(changed(input)).map(key => NAMES[key as keyof typeof NAMES]).join(", ")}`, href: "/settings",
        detail: [shown, preferences.timezone, preferences.locale, relevance && insights?.minimum_change && `Spending changes from ${money(context, relevance.minimum_change_minor, code)}`].filter(Boolean).join(" · "),
        run: async () => {
          if (shown || Object.keys(preferences).length) done(await supabase.rpc("save_workspace_preferences", { p_workspace_id: workspace.id, p_display_currency: shown ?? workspace.display_currency, p_preferences: settingsSchema.parse({ ...saved, ...preferences }) }));
          if (relevance) done(await supabase.from("insight_preferences").upsert({ workspace_id: workspace.id, ...relevance, updated_at: new Date().toISOString() }));
          const earlier = { ...(shown ? { display_currency: workspace.display_currency } : {}), ...Object.fromEntries(Object.keys(preferences).map(key => [key, saved[key as keyof typeof preferences]])),
            ...(relevance ? { insights: { important_only: before.important_only, upcoming_days: before.upcoming_days, max_items: before.max_items, minimum_change: formatInputAmount(before.minimum_change_minor, before.currency_code), minimum_change_currency: before.currency_code } } : {}) };
          return { undo: [{ tool: "settings_change", input: earlier }] };
        } };
    } }),
};
