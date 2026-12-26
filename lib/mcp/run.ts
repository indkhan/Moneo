import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { WorkspaceContext } from "@/lib/auth";
import type { Json, WorkspaceRelation } from "@/lib/database";
import type { Applied } from "@/lib/ai/agent-apply";
import { stableId } from "@/lib/import/propose";
import { readMeanings } from "@/lib/organize/meaning";
import { readableError } from "@/lib/readable-error";
import { serviceDb } from "@/lib/service-db";
import type { AiDataScope } from "@/lib/settings";
import type { Access } from "./access";
import type { McpConnection } from "./server";
import { calendarDate } from "@/lib/finance/calendar";
import { formatMoney } from "@/lib/finance/format";
import { minorDigits } from "@/lib/finance/fx";
import { wealthAmount } from "@/lib/finance/wealth";

const INTERRUPTED_AFTER_MS = 120_000;
const MAX_SUGGESTED_INPUT = 1_000_000;
export type WriteAnswer = { status: "done" | "suggested"; summary: string; href: string | null; activity_id: string; can_undo: boolean; data: Record<string, unknown> | null };
type Entry = { id: string; status: string; summary: string; href: string | null; outcome: Json | null; undo: Json | null; input_hash: string; updated_at: string };
const ENTRY = "id, status, summary, href, outcome, undo, input_hash, updated_at";
const fingerprint = (name: string, input: unknown) => createHash("sha256").update(JSON.stringify([name, input])).digest("hex");
const text = (value: string, max: number) => value.length > max ? `${value.slice(0, max - 1)}…` : value;
function answerOf(entry: Entry): WriteAnswer {
  return { status: entry.status === "suggested" ? "suggested" : "done", summary: entry.summary, href: entry.href, activity_id: entry.id, can_undo: entry.status === "done" && entry.undo !== null,
    data: z.record(z.string(), z.unknown()).nullable().catch(null).parse(entry.outcome) };
}
async function earlier(context: McpContext, key: string): Promise<Entry | null> {
  const { data, error } = await serviceDb().from("mcp_activity").select(ENTRY).eq("connection_id", context.connection.id).eq("request_key", key).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}
function replayed(entry: Entry | null, hash: string): WriteAnswer | null {
  if (!entry) return null;
  if (entry.input_hash !== hash) throw new Error("This request_id was already used for a different change. Use a new one");
  if (entry.status === "failed") return null;
  if (entry.status !== "running") return answerOf(entry);
  if (Date.now() - Date.parse(entry.updated_at) < INTERRUPTED_AFTER_MS) throw new Error("This change is still running. Ask again in a moment with the same request_id");
  return null;
}
async function claim(context: McpContext, name: string, key: string, hash: string, summary: string, before: Entry | null): Promise<string> {
  const db = serviceDb(), now = new Date().toISOString();
  if (before) {
    const { data, error } = await db.from("mcp_activity").update({ status: "running", summary, updated_at: now }).eq("id", before.id).eq("updated_at", before.updated_at).select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("This change is still running. Ask again in a moment with the same request_id");
    return data.id;
  }
  const { data, error } = await db.from("mcp_activity").insert({ workspace_id: context.workspace.id, connection_id: context.connection.id, request_key: key, input_hash: hash, tool: name, status: "running", summary }).select("id").single();
  if (error?.code === "23505") throw new Error("This change is still running. Ask again in a moment with the same request_id");
  if (error) throw new Error(error.message);
  return data.id;
}
async function record(id: string, fields: { status: "done" | "suggested" | "failed"; href?: string | null; outcome?: Json; undo?: Json; proposal_id?: string }): Promise<Entry> {
  const { data, error } = await serviceDb().from("mcp_activity").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", id).select(ENTRY).single();
  if (error) throw new Error(`The change was made, but its record was not saved: ${error.message}`);
  return data;
}
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Json;
async function perform(activityId: string, plan: Plan): Promise<Entry> {
  let written: Awaited<ReturnType<Plan["run"]>>;
  try { written = await plan.run(activityId); }
  catch (cause) {
    await record(activityId, { status: "failed" });
    throw cause;
  }
  return record(activityId, { status: "done", href: written.href ?? plan.href ?? null, ...(written.data ? { outcome: asJson(written.data) } : {}), ...(written.undo ? { undo: asJson(undoSchema.parse(written.undo)) } : {}) });
}
async function suggest(context: McpContext, name: string, input: unknown, activityId: string, plan: Plan): Promise<Entry> {
  if (JSON.stringify(input).length > MAX_SUGGESTED_INPUT) { await record(activityId, { status: "failed" }); throw new Error("This is too large to wait in the Inbox. The connection needs Read and write access for it"); }
  const { data, error } = await serviceDb().from("agent_proposals").insert({ workspace_id: context.workspace.id, agent: "mcp", kind: "mcp_action", conflict_key: `mcp_action:${activityId}`,
    title: text(plan.title, 200), detail: text([plan.detail, `From ${context.connection.name}`].filter(Boolean).join(" · "), 500),
    payload: asJson({ tool: name, input, activityId, connection: { id: context.connection.id, name: context.connection.name } }), evidence: {}, confidence: 100 }).select("id").single();
  if (error?.code === "23505") {
    const waiting = await serviceDb().from("agent_proposals").select("id").eq("workspace_id", context.workspace.id).eq("conflict_key", `mcp_action:${activityId}`).single();
    if (waiting.error) throw new Error(waiting.error.message);
    return record(activityId, { status: "suggested", href: "/inbox", proposal_id: waiting.data.id });
  }
  if (error) { await record(activityId, { status: "failed" }); throw new Error(error.message); }
  return record(activityId, { status: "suggested", href: "/inbox", proposal_id: data.id });
}
export async function runWrite(name: string, tool: McpWriteTool | McpCardTool, input: unknown, context: McpContext, requestKey: string = crypto.randomUUID()): Promise<WriteAnswer> {
  const hash = fingerprint(name, input), before = await earlier(context, requestKey), known = replayed(before, hash);
  if (known) return known;
  if (tool.kind === "card") {
    const card = await tool.propose(input, context);
    if ("message" in card) throw new Error(card.message);
    const activityId = await claim(context, name, requestKey, hash, text(card.title, 300), before);
    return answerOf(await record(activityId, { status: "suggested", href: "/inbox", proposal_id: card.proposalId }));
  }
  const plan = await tool.plan(input, context);
  const activityId = await claim(context, name, requestKey, hash, text(plan.title, 300), before);
  return answerOf(context.connection.access === "write" ? await perform(activityId, plan) : await suggest(context, name, input, activityId, plan));
}
const suggestionSchema = z.object({ tool: z.string(), input: z.unknown(), activityId: z.uuid(), connection: z.object({ id: z.uuid(), name: z.string() }) });
async function writeToolNamed(name: string): Promise<McpWriteTool> {
  const { MCP_TOOLS } = await import("./tools");
  const tool = MCP_TOOLS[name];
  if (tool?.kind !== "write") throw new Error("This version of Moneo no longer knows this change");
  return tool;
}
export async function applySuggestion(context: WorkspaceContext, payload: unknown): Promise<Applied> {
  const suggestion = suggestionSchema.parse(payload), tool = await writeToolNamed(suggestion.tool);
  const plan = await tool.plan(tool.input.parse(suggestion.input), { ...context, connection: { ...suggestion.connection, access: "write" } });
  const entry = await perform(suggestion.activityId, plan);
  return { href: entry.href ?? "/ai/activity?filter=agents", undo: "Undo from the activity log" };
}
export async function undoActivity(context: McpContext | WorkspaceContext, activityId: string) {
  const { supabase, workspace } = context;
  const { data: entry, error } = await supabase.from("mcp_activity").select("id, status, undo, summary, connection_id").eq("workspace_id", workspace.id).eq("id", activityId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!entry) throw new Error("This change was not found");
  if (entry.status === "undone") throw new Error("This change was already undone");
  if (entry.status !== "done" || !entry.undo) throw new Error("This change cannot be undone");
  const steps = undoSchema.parse(entry.undo);
  for (const [index, step] of steps.entries()) {
    const requestId = stableId(`${entry.id}:undo:${index}`);
    if ("rpc" in step) {
      const result = await supabase.rpc(step.rpc, { ...step.args, ...(REVERSALS[step.rpc] ? { p_request_id: requestId } : {}) } as never);
      if (result.error) throw new Error(readableError(result.error));
      if (step.rpc === "undo_payee_answer") await readMeanings(supabase, workspace.id);
      continue;
    }
    const tool = await writeToolNamed(step.tool);
    const plan = await tool.plan(tool.input.parse(step.input), { ...context, connection: { id: entry.connection_id, name: "Moneo", access: "write" } });
    await plan.run(requestId);
  }
  const marked = await serviceDb().from("mcp_activity").update({ status: "undone", updated_at: new Date().toISOString() }).eq("workspace_id", workspace.id).eq("id", entry.id);
  if (marked.error) throw new Error(`Undone, but its record was not updated: ${marked.error.message}`);
  return entry.summary;
}

export type McpContext = WorkspaceContext & { connection: Pick<McpConnection, "id" | "name" | "access"> };
const REVERSALS = {
  clear_transaction_link: false, edit_assumption: true, edit_goal_plan: true, edit_money_metadata: true, edit_scenario_record: true, edit_spending_plan: true, edit_wealth_item: true,
  remove_organize_memory: false, save_organization_rule: false, undo_ai_organization: false, undo_forecast_preferences: false, undo_import_row_decision: false, undo_goal_plan: false, undo_goal_reservation: false,
  undo_manual_balance: false, undo_manual_transaction: false, undo_money_metadata: true, undo_own_account_transfer: false, undo_payee_answer: false, undo_pending_hold_resolution: false, undo_planning_event: false, undo_recurring_occurrence: false,
  undo_scenario_record: false, undo_transaction_batch: false, undo_transaction_classification: false, undo_transaction_correction: false, undo_transaction_link: false, undo_transaction_splits: false,
  undo_wealth_event: false,
} as const;
type Reversal = keyof typeof REVERSALS;
export type UndoStep = { rpc: Reversal; args: Record<string, unknown> } | { tool: string; input: Record<string, unknown> };
const undoSchema = z.array(z.union([
  z.object({ rpc: z.enum(Object.keys(REVERSALS) as [Reversal, ...Reversal[]]), args: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ tool: z.string(), input: z.record(z.string(), z.unknown()) }).strict(),
])).min(1).max(5);
type Written = { data?: Record<string, unknown>; href?: string; undo?: UndoStep[] };
export type Plan = { title: string; detail?: string; href?: string; run: (requestId: string) => Promise<Written> };
export type Card = { proposalId: string; title: string } | { message: string };
type Common = { description: string | ((scopes: readonly AiDataScope[]) => string); input: z.ZodObject; scopes: AiDataScope[]; outside?: true };
export type McpReadTool = Common & { kind: "read"; run: (input: unknown, context: McpContext) => Promise<unknown> };
export type McpWriteTool = Common & { kind: "write"; needs: Exclude<Access, "read">; destructive: boolean; plan: (input: unknown, context: McpContext) => Promise<Plan> };
export type McpCardTool = Common & { kind: "card"; propose: (input: unknown, context: McpContext) => Promise<Card> };
export type McpTool = McpReadTool | McpWriteTool | McpCardTool;
export type McpArea = Record<string, McpTool>;
type Definition<Schema extends z.ZodObject> = { description: string; input: Schema; scopes: AiDataScope[]; outside?: true };
export function listTool<Schema extends z.ZodObject>({ run, ...definition }: Definition<Schema> & { run: (input: z.output<Schema>, context: McpContext) => Promise<unknown> }): McpReadTool {
  return { ...definition, kind: "read", run: (input, context) => run(input as z.output<Schema>, context) };
}
export function writeTool<Schema extends z.ZodObject>({ plan, needs = "suggest", destructive = false, ...definition }: Definition<Schema> & {
  needs?: McpWriteTool["needs"]; destructive?: boolean; plan: (input: z.output<Schema>, context: McpContext) => Promise<Plan>;
}): McpWriteTool {
  return { ...definition, kind: "write", needs, destructive, plan: (input, context) => plan(input as z.output<Schema>, context) };
}
export function cardTool<Schema extends z.ZodObject>({ propose, ...definition }: Definition<Schema> & { propose: (input: z.output<Schema>, context: McpContext) => Promise<Card> }): McpCardTool {
  return { ...definition, kind: "card", propose: (input, context) => propose(input as z.output<Schema>, context) };
}
const RANK: Record<Access, number> = { read: 0, suggest: 1, write: 2 };
const needed = (tool: McpTool): Access => tool.kind === "read" ? "read" : tool.kind === "write" ? tool.needs : "suggest";
export const mayUse = (tool: McpTool, access: Access, scopes: readonly AiDataScope[]) => RANK[access] >= RANK[needed(tool)] && tool.scopes.every(scope => scopes.includes(scope));

export const id = z.uuid();
export const version = z.number().int().min(0).max(2147483646).describe("The version you last read. The change is refused if the record changed since");
export const currency = z.string().regex(/^[A-Z]{3}$/).describe("Three-letter currency code, e.g. EUR");
export const amount = z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/).describe("Positive decimal amount as text, e.g. 12.50");
export const signedAmount = z.string().trim().regex(/^-?\d{1,15}(\.\d{1,4})?$/).describe("Decimal amount as text, negative for money out or owed, e.g. -12.50");
export const direction = z.enum(["out", "in"]).describe("out: money leaves; in: money arrives");
export const day = z.iso.date().describe("YYYY-MM-DD");
export const named = z.string().trim().min(1).max(120);
export const byName = z.string().trim().min(1).max(120).describe("Name or id");
export const noInput = z.object({}).strict();
export const listInput = z.object({ limit: z.number().int().min(1).max(200).default(50), cursor: z.string().regex(/^\d{1,9}$/).optional().describe("nextCursor from the previous page") }).strict();
export const today = (context: McpContext) => calendarDate(new Date(), context.workspace.timezone);
export const money = (context: McpContext, minor: string | bigint, code: string) => formatMoney(minor, code, context.workspace.locale);
export function minor(value: string, code: string): bigint {
  minorDigits(code);
  return wealthAmount(value, code);
}
export function positive(value: string, code: string): bigint {
  const result = minor(value, code);
  if (result <= 0n) throw new Error("The amount must be above zero");
  return result;
}
export const signed = (value: string, code: string, way: "out" | "in") => way === "out" ? -positive(value, code) : positive(value, code);
export function notInFuture(context: McpContext, date: string) {
  if (date > today(context)) throw new Error("The date cannot be in the future");
  return date;
}
export function given<Fields extends Record<string, unknown>>(fields: Fields): Partial<Fields> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Fields>;
}
export function changed<Fields extends Record<string, unknown>>(fields: Fields): Partial<Fields> {
  const patch = given(fields);
  if (!Object.keys(patch).length) throw new Error("Say what to change");
  return patch;
}
export function checked<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  if (result.data === null || result.data === undefined) throw new Error("Not found");
  return result.data;
}
export function found<T>(result: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  if (result.data === null || result.data === undefined) throw new Error(`${what} not found`);
  return result.data;
}
export async function page<Row>(input: { limit: number; cursor?: string }, load: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: { message: string } | null }>) {
  const from = Number(input.cursor ?? 0);
  const rows = checked(await load(from, from + input.limit));
  return { rows: rows.slice(0, input.limit), nextCursor: rows.length > input.limit ? String(from + input.limit) : null };
}
const ENTITY = { accounts: "account", categories: "category", merchants: "merchant", expense_people: "person" } as const;
async function lookupName<Table extends keyof typeof ENTITY>(context: McpContext, table: Table, text: string): Promise<{ id: string; name: string }> {
  const { data, error } = await context.supabase.from(table as "categories").select("id, name").eq("workspace_id", context.workspace.id).order("name").limit(5000);
  if (error) throw new Error(error.message);
  const word = text.toLocaleLowerCase("en"), exact = data.filter(row => row.id === text || row.name.toLocaleLowerCase("en") === word);
  const [match] = exact;
  if (match && exact.length === 1) return match;
  const near = data.filter(row => row.name.toLocaleLowerCase("en").includes(word)).slice(0, 10).map(row => row.name);
  throw new Error(exact.length > 1 ? `Several ${table} are called "${text}"; use the id` : `There is no ${ENTITY[table]} called "${text}"${near.length ? `. Close names: ${near.join(", ")}` : ""}`);
}
export const categoryOf = (context: McpContext, text: string) => lookupName(context, "categories", text);
export const merchantOf = (context: McpContext, text: string) => lookupName(context, "merchants", text);
export const personOf = (context: McpContext, text: string) => lookupName(context, "expense_people", text);
export async function accountOf(context: McpContext, text: string, code?: string) {
  const { id: accountId } = await lookupName(context, "accounts", text);
  const account = found(await context.supabase.from("accounts").select("id, name, type, currency_code, version, archived_at").eq("workspace_id", context.workspace.id).eq("id", accountId).maybeSingle(), "Account");
  if (account.archived_at) throw new Error(`${account.name} is archived`);
  if (code && account.currency_code !== code) throw new Error(`${account.name} holds ${account.currency_code}, not ${code}`);
  return account;
}
export async function transactionOf(context: McpContext, transactionId: string) {
  return found(await context.supabase.from("transactions").select("id, version, description, posted_on, amount_minor::text, currency_code, category_id, merchant_id, note, tags, event_name, kind, status, transfer_id, refund_of_id, account_id")
    .eq("workspace_id", context.workspace.id).eq("id", transactionId).maybeSingle(), "Transaction");
}
export const transactionLink = (transactionId: string) => `/money/transactions?transaction=${transactionId}`;
export async function versionsOf(context: McpContext, ids: string[]) {
  const rows = checked(await context.supabase.from("transactions").select("id, version").eq("workspace_id", context.workspace.id).in("id", ids));
  if (rows.length !== new Set(ids).size) throw new Error("Transaction not found");
  return rows;
}
type Versioned = "accounts" | "transaction_views" | "goals" | "financial_assumptions" | "spending_plans" | "scenarios" | "scenario_overrides" | "wealth_items" | "transactions" | "forecast_preferences";
async function currentVersion(context: McpContext, table: Versioned, recordId: string) {
  const column = table === "forecast_preferences" ? "workspace_id" : "id";
  const row = checked(await context.supabase.from(table as "goals").select("version").eq("workspace_id", context.workspace.id).eq(column as "id", recordId).single());
  return row.version;
}
type EventTable = Extract<WorkspaceRelation, "money_metadata_events" | "planning_events" | "goal_events" | "goal_reservation_events" | "scenario_events" | "forecast_preference_events" | "wealth_events" | "transaction_split_sets" | "transaction_links" | "transaction_batches">;
export async function recordedAs(context: McpContext, table: EventTable, requestId: string) {
  return checked(await context.supabase.from(table as "goal_events").select("id").eq("workspace_id", context.workspace.id).eq("request_id", requestId).single()).id;
}
type EventUndo = Extract<Reversal, "undo_money_metadata" | "undo_planning_event" | "undo_goal_plan" | "undo_goal_reservation" | "undo_scenario_record" | "undo_forecast_preferences" | "undo_wealth_event">;
export async function undoEvent(context: McpContext, rpc: EventUndo, events: EventTable, requestId: string, table: Versioned, recordId: string) {
  const [event, expected] = await Promise.all([recordedAs(context, events, requestId), currentVersion(context, table, recordId)]);
  return { rpc, args: { p_event_id: event, p_expected_version: expected } };
}
export function done(result: { error: { message: string } | null }) {
  if (result.error) throw new Error(result.error.message);
}
export function insertedOnce(result: { error: { code: string; message: string } | null }, alreadyThere?: string) {
  const { error } = result;
  if (!error || (error.code === "23505" && error.message.includes("_pkey"))) return;
  throw new Error(error.code === "23505" && alreadyThere ? alreadyThere : error.message);
}
