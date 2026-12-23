import { z } from "zod";
import type { WorkspaceRelation } from "@/lib/database";
import { calendarDate } from "@/lib/finance/calendar";
import { formatMoney } from "@/lib/finance/format";
import { minorDigits } from "@/lib/finance/fx";
import { wealthAmount } from "@/lib/finance/wealth";
import type { McpContext, Reversal } from "./registry";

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
export async function currentVersion(context: McpContext, table: Versioned, recordId: string) {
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
