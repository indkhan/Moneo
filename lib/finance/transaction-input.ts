import { z } from "zod";
import { parseManualAmount, formatInputAmount } from "./format";
import type { Db } from "@/lib/database";

export { parseManualAmount };
export function directedAmount(value: string, direction: string, currency: string): bigint {
  const minor = parseManualAmount(value, currency);
  if (minor < 0n) throw new Error("Enter the amount without a minus sign, and choose Money out or Money in");
  return direction === "out" ? -minor : minor;
}
export const versionedRows = z.array(z.object({ id: z.uuid(), version: z.number().int().min(0).max(2147483647) }).strict()).min(1).max(50)
  .refine(rows => new Set(rows.map(row => row.id)).size === rows.length, "Select each transaction once");
export function bulkInput(value: unknown) {
  const input = z.object({ rows: versionedRows, requestId: z.uuid(), confirmed: z.literal("true"), mode: z.enum(["category", "merchant", "tags", "event"]), value: z.string().max(1000) }).parse(value);
  let patch: Record<string, unknown>;
  if (input.mode === "category" || input.mode === "merchant") patch = { [input.mode === "merchant" ? "merchant_id" : "category_id"]: input.value ? z.uuid().parse(input.value) : null };
  else if (input.mode === "event") patch = { event_name: z.string().trim().max(120).parse(input.value) || null };
  else patch = { tags: z.array(z.string().min(1).max(40)).max(20).parse([...new Set(input.value.split(",").map(tag => tag.trim().toLowerCase()).filter(Boolean))].sort()) };
  return { rows: input.rows, requestId: input.requestId, patch };
}
export function splitInput(value: unknown, currency: string, parentMinor: bigint) {
  const rows = z.array(z.object({ amount: z.string(), categoryId: z.uuid().nullable(), personId: z.uuid().nullable().optional(), note: z.string().trim().max(500) }).strict()).min(1).max(20).parse(value);
  const result = rows.map(row => ({ amount_minor: parseManualAmount(row.amount, currency).toString(), category_id: row.categoryId, note: row.note, ...(row.personId ? { person_id: row.personId } : {}) }));
  const amounts = result.map(row => BigInt(row.amount_minor));
  if (amounts.some(amount => amount === 0n || (amount > 0n) !== (parentMinor > 0n)) || amounts.reduce((sum, amount) => sum + amount, 0n) !== parentMinor)
    throw new Error("Allocations must have the source direction and exactly equal its amount");
  const people = rows.flatMap(row => row.personId ? [row.personId] : []);
  if (people.length !== new Set(people).size) throw new Error("Add each person once");
  if (people.length && parentMinor >= 0n) throw new Error("Only money out can be shared with people");
  if (rows.some(row => row.personId && row.categoryId)) throw new Error("A person's share has no category; choose a category for your own share");
  return result;
}

export type LedgerRow = {
  id: string; date: string; description: string; amountMinor: bigint; currency: string; accountId: string;
  categoryId: string | null; payee: string | null; kind: string; status: string; reviewReasons: string[];
};
export const reviewed = (row: LedgerRow) => row.status === "posted" && row.kind === "ordinary" && !row.reviewReasons.length;
export const median = (values: bigint[]) => {
  const sorted = [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0), upper = sorted[Math.floor(sorted.length / 2)] ?? 0n, lower = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0n;
  return (lower + upper + (lower === upper ? 0n : 1n)) / 2n;
};
type Stored = { id: string; date: string; description: string; amount_minor: string; currency_code: string; account_id: string; category_id: string | null; merchant_id: string | null; kind: string; status: string; review_reasons: string[] | null };
const MOST = 10_000;
export async function loadLedger(db: Db, workspaceId: string, since: string, table: "transactions" | "effective_transactions" = "transactions") {
  const rows: LedgerRow[] = [], date = table === "transactions" ? "posted_on" : "counts_on";
  for (let offset = 0; offset < MOST; offset += 1000) {
    const page = await db.from(table as "transactions").select(`id, date:${date}, description, amount_minor::text, currency_code, account_id, category_id, merchant_id, kind, status, review_reasons`).eq("workspace_id", workspaceId).neq("status", "voided").gte(date, since)
      .order(date, { ascending: false }).order("id", { ascending: false }).range(offset, offset + 999).overrideTypes<Stored[], { merge: false }>();
    if (page.error) throw new Error(page.error.message);
    rows.push(...page.data.map(row => ({ id: row.id, date: row.date, description: row.description, amountMinor: BigInt(row.amount_minor), currency: row.currency_code, accountId: row.account_id,
      categoryId: row.category_id, payee: row.merchant_id, kind: row.kind, status: row.status, reviewReasons: row.review_reasons ?? [] })));
    if (page.data.length < 1000) break;
  }
  return rows;
}

type Narrows<Q> = { is(column: string, value: null): Q; neq(column: string, value: string): Q; or(filters: string): Q };
export const needsCategory = <Q extends Narrows<Q>>(query: Q): Q => query.is("category_id", null).neq("kind", "transfer").or("meaning.is.null,meaning.in.(earned,back)");

const MOST_TEXT = 140, MOST_MINOR = 99_999_999_999n;
const oneLine = (text: string, most: number) => text.replace(/\s+/g, " ").trim().slice(0, most);
export function paymentCode({ name, iban, amountMinor, text }: { name: string; iban: string; amountMinor: bigint; text: string }): string | null {
  if (amountMinor <= 0n || amountMinor > MOST_MINOR || !name.trim()) return null;
  return ["BCD", "002", "1", "SCT", "", oneLine(name, 70), iban, `EUR${formatInputAmount(amountMinor, "EUR")}`, "", "", oneLine(text, MOST_TEXT)].join("\n");
}
