import type { Db } from "@/lib/database";
import { stableId } from "@/lib/import/row";
import { logError } from "@/lib/log";
import { rateBook } from "./fx";
import { linesPaidBack, paybackParts, paybackValue } from "./paybacks";
import { isLoanLine } from "./shared-expense-types";
import { decideSharedPayback, listPersonLines } from "./shared-expenses";
import { absMinor } from "./minor";

export type CashPayback = { personId: string; amountMinor: bigint; currencyCode: string; today: string; accountId: string | null; requestId: string };

async function cashAccountId(db: Db, workspaceId: string, currencyCode: string, chosen: string | null): Promise<string> {
  const { data, error } = await db.from("accounts").select("id").eq("workspace_id", workspaceId).eq("type", "cash").eq("currency_code", currencyCode).is("archived_at", null);
  if (error) throw new Error(error.message);
  if (chosen && data.some(account => account.id === chosen)) return chosen;
  const [only, another] = data;
  if (another) throw new Error("Choose which cash account");
  if (only) return only.id;
  const created = await db.from("accounts").insert({ workspace_id: workspaceId, name: "Cash", type: "cash", currency_code: currencyCode }).select("id").single();
  if (created.error) throw new Error(created.error.message);
  return created.data.id;
}

export async function settleInCash(db: Db, workspaceId: string, { personId, amountMinor, currencyCode, today, accountId, requestId }: CashPayback): Promise<{ transactionId: string }> {
  const lines = (await listPersonLines(db, workspaceId)).filter(line => line.personId === personId && line.currencyCode === currencyCode);
  const payment = { amountMinor, currencyCode, postedOn: today }, book = rateBook([], currencyCode), paid = absMinor(amountMinor);
  const openMinor = lines.reduce((sum, line) => sum + paybackValue(line, payment, book), 0n);
  if (paid === 0n || paid > openMinor) throw new Error("That is more than what is open");
  const parts = paybackParts(linesPaidBack(lines, payment, book), payment, paid, book), name = lines[0]?.personName ?? "";
  const account = await cashAccountId(db, workspaceId, currencyCode, accountId);
  const { data, error } = await db.rpc("create_manual_transaction", { p_account_id: account, p_posted_on: today, p_description: amountMinor > 0n ? `${name} paid back in cash` : `Paid ${name} back in cash`,
    p_amount_minor: amountMinor.toString(), p_status: "posted", p_category_id: null, p_note: "", p_request_id: requestId });
  if (error || !data.id) throw new Error(error?.message ?? "The cash payment was not saved");
  const transactionId = data.id;
  try {
    await decideSharedPayback(db, { paymentId: transactionId, paymentVersion: 0, requestId: stableId(`${requestId}:payback`), kind: "confirm", payerPersonId: personId,
      shares: parts.flatMap(({ share, amountMinor: minor }) => isLoanLine(share) ? [] : [{ shareId: share.id, transactionVersion: share.transactionVersion, amountMinor: minor.toString() }]),
      loans: parts.flatMap(({ share, amountMinor: minor }) => isLoanLine(share) ? [{ itemId: share.id, amountMinor: minor.toString() }] : []) });
  } catch (cause) {
    await removeUnusedCash(db, workspaceId, transactionId);
    throw cause;
  }
  return { transactionId };
}

async function removeUnusedCash(db: Db, workspaceId: string, transactionId: string): Promise<void> {
  const { data: entry } = await db.from("manual_transaction_entries").select("id, version").eq("workspace_id", workspaceId).eq("transaction_id", transactionId).maybeSingle();
  if (!entry) return;
  const { error } = await db.rpc("undo_manual_transaction", { p_entry_id: entry.id, p_entry_version: entry.version, p_expected_version: 0 });
  if (error) logError("server", "cash_payback_left_a_transaction", "A cash payment stayed in Activity although it paid nothing back", error.message, { workspaceId });
}
