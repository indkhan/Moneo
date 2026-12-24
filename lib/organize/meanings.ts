import { randomUUID } from "node:crypto";
import { allPages } from "@/lib/all-pages";
import { loadRawContext } from "@/lib/bank/raw-context";
import type { Db } from "@/lib/database";
import { readPayments, type Payment } from "./meaning";
import type { Meaning } from "./meaning-labels";

const PAGE = 1000;
type Row = { id: string; version: number; posted_on: string; amount_minor: string; currency_code: string; description: string; kind: string; refund_of_id: string | null; meaning: string | null; meaning_by: string | null;
  identity_id: string | null; merchant_id: string | null; organized_by: string | null; categories: { name: string } | null; merchants: { name: string } | null; organize_identities: { kind: string; display_name: string } | null };

const payeeOf = (row: Row) => row.merchant_id ? `merchant:${row.merchant_id}` : row.identity_id ? `identity:${row.identity_id}` : null;

export async function readMeanings(db: Db, workspaceId: string) {
  const [rows, memory, links] = await Promise.all([
    allPages<Row>((from, to, count) => db.from("transactions")
      .select("id, version, posted_on, amount_minor::text, currency_code, description, kind, refund_of_id, meaning, meaning_by, identity_id, merchant_id, organized_by, categories(name), merchants(name), organize_identities(kind, display_name)", count ? { count } : undefined)
      .eq("workspace_id", workspaceId).eq("status", "posted").neq("kind", "transfer").order("id").range(from, to).overrideTypes<Row[], { merge: false }>(), PAGE),
    db.from("organize_memory").select("identity_id, incoming").eq("workspace_id", workspaceId).not("incoming", "is", null).limit(5000),
    db.from("transaction_links").select("counterpart_transaction_id, primary_transaction_id, original_equivalent_minor::text, undone_at").eq("workspace_id", workspaceId).eq("operation", "refund").limit(20_000),
  ]);
  if (memory.error) throw new Error(memory.error.message);
  if (links.error) throw new Error(links.error.message);
  const answered = new Map(memory.data.map(row => [row.identity_id, row.incoming as Meaning]));
  const undoneByOwner = new Set(links.data.filter(link => link.undone_at).map(link => `${link.primary_transaction_id}:${link.counterpart_transaction_id}`));
  const equivalent = new Map(links.data.filter(link => !link.undone_at).map(link => [link.primary_transaction_id, link.original_equivalent_minor]));
  const refunded = new Map<string, bigint>();
  for (const row of rows) if (row.refund_of_id) refunded.set(row.refund_of_id, (refunded.get(row.refund_of_id) ?? 0n) + BigInt(equivalent.get(row.id) ?? row.amount_minor));
  const open = rows.filter(row => row.kind === "ordinary" && BigInt(row.amount_minor) > 0n && row.meaning_by !== "owner");
  const facts = await loadRawContext(db, workspaceId, open.map(row => row.id));
  const answers = new Map<string, Meaning>();
  for (const row of rows) {
    const payee = payeeOf(row), answer = row.identity_id ? answered.get(row.identity_id) : undefined;
    if (payee && answer) answers.set(payee, answer);
  }
  const readable = new Set(open.map(row => row.id));
  const payments = rows.filter(row => readable.has(row.id) || (row.kind === "ordinary" && BigInt(row.amount_minor) < 0n)).map((row): Payment => ({
    id: row.id, amountMinor: BigInt(row.amount_minor), currency: row.currency_code, date: row.posted_on, description: row.description, payee: payeeOf(row),
    payeeName: row.merchants?.name ?? row.organize_identities?.display_name ?? null, payeeKind: (row.organize_identities?.kind ?? (row.merchant_id ? "merchant" : null)) as Payment["payeeKind"],
    category: row.categories?.name ?? null, categoryFrom: row.organized_by === "owner" || row.organized_by === "memory" ? "owner" : row.organized_by === "ai" ? "ai" : "source", refundedMinor: refunded.get(row.id), facts: facts.get(row.id) ?? null }));
  const byId = new Map(rows.map(row => [row.id, row]));

  let changed = 0, refunds = 0;
  const readings = readPayments(payments, answers);
  for (const reading of readings) {
    const row = byId.get(reading.id), purchase = reading.refundOf ? byId.get(reading.refundOf) : undefined;
    if (!row || !purchase || undoneByOwner.has(`${row.id}:${purchase.id}`)) continue;
    const linked = await db.rpc("link_transactions", { p_operation: "refund", p_primary_id: row.id, p_expected_version: row.version, p_other_id: purchase.id, p_other_version: purchase.version,
      p_fx_rate_id: null, p_fees: [], p_request_id: randomUUID() });
    if (!linked.error) refunds++;
  }
  const fresh = readings.filter(reading => byId.get(reading.id)?.meaning !== reading.meaning);
  for (let offset = 0; offset < fresh.length; offset += PAGE) {
    const saved = await db.rpc("derive_payment_meanings", { p_workspace_id: workspaceId, p_items: fresh.slice(offset, offset + PAGE).map(({ id, meaning }) => ({ id, meaning })) });
    if (saved.error) throw new Error(saved.error.message);
    changed += saved.data ?? 0;
  }
  return { changed, refunds };
}
