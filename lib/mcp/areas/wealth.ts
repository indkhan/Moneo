import { z } from "zod";
import { iouCreateSchema, iouRecord } from "@/lib/finance/iou";
import { createSharedExpensePerson, listExpensePersonAccounts, setExpensePersonAccount } from "@/lib/finance/shared-expenses";
import { decimalRatio, holdingValue } from "@/lib/finance/wealth";
import { normalizeIban } from "@/lib/iban";
import { refreshPaybacksAfterLoanChange, refreshPaybacksAfterPersonChange } from "@/lib/organize/shared-payback-review";
import { listTool, writeTool, type McpArea, type McpContext } from "../registry";
import { accountOf, amount, byName, currency, day, done, found, id, listInput, minor, money, named, notInFuture, page, personOf, positive, today, undoEvent, version } from "../support";

const RECORD = "kind, name, currency_code, amount_minor::text, quantity_text, unit_price_text, cost_basis_minor::text, as_of, linked_account_id, payment_account_id, annual_rate_text, monthly_payment_minor::text, next_payment_on, payment_assumption_id, payment_transaction_id";
const decimal = z.string().trim().regex(/^\d{1,24}(\.\d{1,18})?$/);
const href = "/money/wealth";
const nullable = <Schema extends z.ZodType>(schema: Schema) => schema.nullable().optional();

const fields = {
  value: amount.optional().describe("What it is worth, or what is owed. For holdings give quantity and unit_price instead"), quantity: decimal.optional(), unit_price: decimal.optional(), cost: nullable(amount).describe("What it cost to buy"), as_of: day.optional(),
  inside_account: nullable(byName).describe("The account whose balance already includes it, so it is not counted twice"), yearly_rate_percent: nullable(decimal).describe("Debts only"), monthly_payment: amount.optional().describe("Debts only"), next_payment_on: nullable(day), paid_from: nullable(byName).describe("Debts only"),
};
type Kind = "holding" | "asset" | "debt";
type Fields = { [Key in keyof typeof fields]?: z.output<(typeof fields)[Key]> };
type WealthRecord = { kind: string; name: string; currency_code: string; amount_minor: string; quantity_text: string | null; unit_price_text: string | null; cost_basis_minor: string | null; as_of: string; linked_account_id: string | null; payment_account_id: string | null;
  annual_rate_text: string | null; monthly_payment_minor: string | null; next_payment_on: string | null; payment_assumption_id: string | null; payment_transaction_id: string | null };

const itemOf = async ({ supabase, workspace }: McpContext, itemId: string) =>
  found(await supabase.from("wealth_items").select(RECORD).eq("workspace_id", workspace.id).eq("id", itemId).is("removed_at", null).maybeSingle(), "Item");

async function filled(context: McpContext, base: WealthRecord, input: Fields): Promise<WealthRecord> {
  const code = base.currency_code, debt = base.kind === "debt", holding = base.kind === "holding";
  if (!holding && (input.quantity !== undefined || input.unit_price !== undefined)) throw new Error("Only holdings have a quantity and unit price");
  if (!debt && [input.yearly_rate_percent, input.monthly_payment, input.next_payment_on, input.paid_from].some(value => value !== undefined)) throw new Error("Only debts have a rate and payments");
  if (holding && input.value !== undefined) throw new Error("Give a holding's quantity and unit_price; its value is calculated");
  if (input.yearly_rate_percent) { const ratio = decimalRatio(input.yearly_rate_percent); if (ratio.numerator > 1000n * ratio.denominator) throw new Error("This yearly rate is too high"); }
  const quantity = input.quantity ?? base.quantity_text, price = input.unit_price ?? base.unit_price_text;
  if (holding && (!quantity || !price)) throw new Error("A holding needs quantity and unit_price");
  const value = holding && quantity && price ? holdingValue(quantity, price, code) : input.value === undefined ? BigInt(base.amount_minor) : (debt ? -1n : 1n) * minor(input.value, code);
  const accountId = async (name: string | null | undefined, before: string | null) => name === undefined ? before : name === null ? null : (await accountOf(context, name, code)).id;
  return { ...base, amount_minor: value.toString(), quantity_text: holding ? quantity : null, unit_price_text: holding ? price : null, as_of: notInFuture(context, input.as_of ?? today(context)),
    cost_basis_minor: input.cost === undefined ? base.cost_basis_minor : input.cost === null ? null : minor(input.cost, code).toString(), linked_account_id: await accountId(input.inside_account, base.linked_account_id), payment_account_id: await accountId(input.paid_from, base.payment_account_id),
    annual_rate_text: input.yearly_rate_percent === undefined ? base.annual_rate_text : input.yearly_rate_percent ?? (debt ? "0" : null), monthly_payment_minor: input.monthly_payment === undefined ? base.monthly_payment_minor : minor(input.monthly_payment, code).toString(),
    next_payment_on: input.next_payment_on === undefined ? base.next_payment_on : input.next_payment_on };
}

async function save(context: McpContext, itemId: string, expected: number, record: WealthRecord | null, requestId: string) {
  done(await context.supabase.rpc("edit_wealth_item", { p_id: itemId, p_expected_version: expected, p_record: record ?? {}, p_remove: record === null, p_request_id: requestId }));
  await refreshPaybacksAfterLoanChange(context.supabase, context.workspace.id, itemId);
  const undo = await undoEvent(context, "undo_wealth_event", "wealth_events", requestId, "wealth_items", itemId);
  return { data: { item_id: itemId, version: undo.args.p_expected_version }, undo: [undo] };
}

export const wealth: McpArea = {
  wealth_records: listTool({ description: "Assets, holdings, debts and loans with the version each edit needs", input: listInput, scopes: ["planning"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("wealth_items").select(`id, ${RECORD}, person_id, version`).eq("workspace_id", workspace.id).is("removed_at", null).order("name").order("id").range(from, to));
      return { items: rows, nextCursor };
    } }),
  wealth_create: writeTool({ description: "Add an asset, an investment holding or a debt. For money lent to or borrowed from a person use people_add_loan", input: z.object({ kind: z.enum(["holding", "asset", "debt"]), name: named, currency, ...fields }).strict(), scopes: ["planning"],
    plan: async (input, context) => {
      const kind: Kind = input.kind, debt = kind === "debt";
      if (kind !== "holding" && input.value === undefined) throw new Error("Say what it is worth");
      const record = await filled(context, { kind, name: input.name, currency_code: input.currency, amount_minor: "0", quantity_text: null, unit_price_text: null, cost_basis_minor: null, as_of: today(context), linked_account_id: null, payment_account_id: null,
        annual_rate_text: debt ? "0" : null, monthly_payment_minor: debt ? "0" : null, next_payment_on: null, payment_assumption_id: null, payment_transaction_id: null }, input);
      return { title: `Add ${kind === "asset" ? "" : `the ${kind} `}${input.name}: ${money(context, record.amount_minor, input.currency)}`, detail: record.as_of, href, run: requestId => save(context, requestId, 0, record, requestId) };
    } }),
  wealth_edit: writeTool({ description: "Update what an item is worth or its details, or remove it", input: z.object({ item_id: id, version, name: named.optional(), ...fields, removed: z.literal(true).optional() }).strict(), scopes: ["planning"], destructive: true,
    plan: async ({ item_id, version: expected, name, removed, ...input }, context) => {
      const current = await itemOf(context, item_id);
      if (removed) return { title: `Remove ${current.name}`, href, run: requestId => save(context, item_id, expected, null, requestId) };
      const record = await filled(context, { ...current, name: name ?? current.name }, input);
      return { title: `Update ${record.name}: ${money(context, record.amount_minor, record.currency_code)}`, detail: record.as_of, href, run: requestId => save(context, item_id, expected, record, requestId) };
    } }),
};

export const people: McpArea = {
  people_list: listTool({ description: "People the owner shares expenses or loans with", input: listInput, scopes: ["planning"],
    run: async (input, { supabase, workspace }) => {
      const [{ rows, nextCursor }, ibans] = await Promise.all([page(input, (from, to) => supabase.from("expense_people").select("id, name").eq("workspace_id", workspace.id).order("name").order("id").range(from, to)), listExpensePersonAccounts(supabase, workspace.id)]);
      return { people: rows.map(person => ({ ...person, iban: ibans[person.id] ?? null })), nextCursor };
    } }),
  people_create: writeTool({ description: "Add a person", input: z.object({ name: z.string().trim().min(1).max(100) }).strict(), scopes: ["planning"],
    plan: async ({ name }, context) => ({ title: `Add ${name}`, href: "/money/shared-expenses", run: async () => ({ data: { person_id: (await createSharedExpensePerson(context.supabase, name)).id } }) }) }),
  people_set_iban: writeTool({ description: "Save the IBAN a person pays from, so their paybacks are recognised. Null forgets it", input: z.object({ person: byName, iban: z.string().trim().max(60).nullable() }).strict(), scopes: ["planning"],
    plan: async (input, context) => {
      const person = await personOf(context, input.person), iban = input.iban === null ? null : normalizeIban(input.iban);
      if (input.iban !== null && !iban) throw new Error("This IBAN is not valid");
      const before = (await listExpensePersonAccounts(context.supabase, context.workspace.id))[person.id] ?? null;
      return { title: iban ? `Save ${person.name}'s IBAN` : `Forget ${person.name}'s IBAN`, detail: iban ? `Ends in ${iban.slice(-4)}` : "", href: "/money/shared-expenses",
        run: async () => {
          await setExpensePersonAccount(context.supabase, person.id, iban);
          await refreshPaybacksAfterPersonChange(context.workspace.id, person.id);
          return { data: { person_id: person.id }, undo: [{ tool: "people_set_iban", input: { person: person.id, iban: before } }] };
        } };
    } }),
  people_add_loan: writeTool({ description: "Record money lent to or borrowed from a person", input: z.object({ person: z.string().trim().min(1).max(100), direction: z.enum(["lent", "borrowed"]), amount, currency, date: day.optional() }).strict(), scopes: ["planning"],
    plan: async (input, context) => {
      const value = positive(input.amount, input.currency), date = notInFuture(context, input.date ?? today(context));
      const record = iouRecord(iouCreateSchema.parse({ direction: input.direction, person: input.person, amountMinor: value.toString(), currencyCode: input.currency, date }));
      return { title: `${input.direction === "lent" ? "Lent to" : "Borrowed from"} ${input.person}: ${money(context, value, input.currency)}`, detail: date, href, run: requestId => save(context, requestId, 0, record, requestId) };
    } }),
};
