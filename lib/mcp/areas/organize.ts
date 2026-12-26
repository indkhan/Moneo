import { z } from "zod";
import { organizationDescriptionKey } from "@/lib/import/organization";
import { setMemory } from "@/lib/organize/load";
import { listTool, writeTool, type McpArea, type UndoStep } from "@/lib/mcp/run";
import { byName, categoryOf, checked, found, id, insertedOnce, listInput, merchantOf, page, version, versionsOf } from "@/lib/mcp/run";
import { containingText } from "@/lib/like-pattern";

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
