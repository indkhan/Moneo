import type { PostgrestQueryBuilder, SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Json, Database as Generated } from "./database.types";
import type { SettlementReceipt } from "@/lib/finance/recurring";
import { exactText } from "./like-pattern";

export const jsonObject = z.record(z.string(), z.unknown());
type Wire<Value> = [NonNullable<Json>] extends [NonNullable<Value>] ? unknown : Value extends number ? Value | string : Value;
type WireFields<Fields> = { [Field in keyof Fields]: Wire<Fields[Field]> };
type WireArgs<Args> = { [Arg in keyof Args]: Wire<Args[Arg]> | null };
type JsonReturns = {
  start_chat_request: { started: boolean; status: string; answer: string | null; parent: string | null };
  control_import: { started: boolean; totalRows: number; runVersion: number };
  create_organization_review: { id: string };
  create_manual_transaction: { id: string | null };
};
type JsonColumns = { recurring_occurrence_settlements: { receipt: SettlementReceipt } };
type RowFields<Table, Row> = Table extends keyof JsonColumns ? Omit<Row, keyof JsonColumns[Table]> & JsonColumns[Table] : Row;
type FilledByTrigger = { spending_plans: "rollover_from" };
type Optional<Fields, Keys> = Omit<Fields, Extract<keyof Fields, Keys>> & { [Key in Extract<keyof Fields, Keys>]?: Fields[Key] };
type InsertFields<Table, Insert> = Table extends keyof FilledByTrigger ? Optional<WireFields<Insert>, FilledByTrigger[Table]> : WireFields<Insert>;
type WithWireTypes<Schema> = {
  [Section in keyof Schema]: Section extends "Tables"
    ? { [Table in keyof Schema[Section]]: Schema[Section][Table] extends { Row: infer Row; Insert: infer Insert; Update: infer Update }
        ? Omit<Schema[Section][Table], "Row" | "Insert" | "Update"> & { Row: RowFields<Table, Row>; Insert: InsertFields<Table, Insert>; Update: WireFields<Update> }
        : Schema[Section][Table] }
    : Section extends "Functions"
      ? { [Fn in keyof Schema[Section]]: Schema[Section][Fn] extends { Args: infer Args }
          ? Omit<Schema[Section][Fn], "Args" | "Returns"> & { Args: WireArgs<Args>; Returns: Fn extends keyof JsonReturns ? JsonReturns[Fn] : Schema[Section][Fn] extends { Returns: infer Returns } ? Returns : never }
          : Schema[Section][Fn] }
      : Schema[Section];
};
export type Database = { public: WithWireTypes<Generated["public"]> };
export type Db = SupabaseClient<Database>;
export type { Json };
type Schema = Database["public"];
type Relations = Schema["Tables"] & Schema["Views"];
type ReadRpc = "data_query" | "similar_transaction_ids" | "exchange_rates_for";
type ReadonlyClient = SupabaseClient<{ public: Omit<Schema, "Functions"> & { Functions: Pick<Schema["Functions"], ReadRpc> } }>;
export type ReadonlyDb = {
  from<Name extends string & keyof Relations>(relation: Name): Pick<PostgrestQueryBuilder<{ PostgrestVersion: "12" }, Schema, Relations[Name], Name>, "select">;
  rpc: ReadonlyClient["rpc"];
};
export type WorkspaceRelation = { [Name in keyof Relations]: Relations[Name] extends { Row: { workspace_id: string | null } } ? Name : never }[keyof Relations] & string;
type Answer = { data: unknown; error: { message: string } | null };
type Data<R> = Extract<R, { error: null }> extends { data: infer D } ? D : never;
export const checked = <R extends Answer>(result: R): Data<R> => { if (result.error) throw new Error(result.error.message); return result.data as Data<R>; };

type Page = PromiseLike<{ data: unknown[] | null; error: unknown; count?: number | null }>;
const PARALLEL = 6;
export async function allPages<T>(page: (from: number, to: number, count?: "exact") => Page, requested = 1000): Promise<T[]> {
  let size = requested;
  const read = async (index: number, count?: "exact") => {
    const result = await page(index * size, index * size + size - 1, count);
    if (result.error) throw result.error;
    return { rows: (result.data ?? []) as T[], count: result.count };
  };
  const first = await read(0, "exact");
  const total = first.count ?? 0;
  if (first.rows.length && first.rows.length < size && total > first.rows.length) size = first.rows.length;
  const counted = Math.ceil(total / size);
  const pages = [first.rows];
  for (let next = 1; next < counted; next += PARALLEL) {
    const batch = await Promise.all(Array.from({ length: Math.min(PARALLEL, counted - next) }, (_, index) => read(next + index)));
    pages.push(...batch.map(result => result.rows));
  }
  while (pages.at(-1)!.length === size) pages.push((await read(pages.length)).rows);
  return pages.flat();
}

export function perClient<Client extends object, Args extends unknown[], Result>(read: (client: Client, ...args: Args) => Promise<Result>) {
  const memo = new WeakMap<Client, Map<string, Promise<Result>>>();
  return (client: Client, ...args: Args): Promise<Result> => {
    let reads = memo.get(client);
    if (!reads) memo.set(client, reads = new Map());
    const key = JSON.stringify(args);
    let result = reads.get(key);
    if (!result) reads.set(key, result = read(client, ...args));
    return result;
  };
}

const bodyThatIsNotJsonFailsValidation = () => null;
export const jsonBodyOrNull = (source: { json(): Promise<unknown> }): Promise<unknown> => source.json().catch(bodyThatIsNotJsonFailsValidation);

export async function categoryByName(supabase: Db, workspaceId: string, name: string): Promise<{ id: string; name: string }> {
  const existing = await supabase.from("categories").select("id, name").eq("workspace_id", workspaceId).ilike("name", exactText(name)).limit(1).maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) return existing.data;
  const created = await supabase.from("categories").upsert({ workspace_id: workspaceId, name }, { onConflict: "workspace_id,name" }).select("id, name").single();
  if (created.error) throw new Error(created.error.message);
  return created.data;
}

const FORMS: Record<string, string> = { gmbh: "GmbH", mbh: "mbH", ag: "AG", kg: "KG", kgaa: "KGaA", se: "SE", eg: "eG", ev: "e.V.", ug: "UG", ohg: "OHG", ltd: "Ltd", inc: "Inc", llc: "LLC", sarl: "SARL", bv: "BV", co: "Co" };
const LETTERS = 5;
export function properName(name: string) {
  const letters = name.match(/\p{L}/gu) ?? [];
  if (letters.length < LETTERS || /\p{Ll}/u.test(name)) return name;
  return name.toLowerCase().replace(/\p{L}+/gu, word => FORMS[word] ?? (word.length < 4 && !/[aeiouyäöü]/.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)));
}
