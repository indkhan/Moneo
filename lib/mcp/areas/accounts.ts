import { z } from "zod";
import { loadBalanceEvidence, resolveBalances } from "@/lib/finance/balances";
import { linkOwnTransfers } from "@/lib/finance/own-transfers";
import { normalizeIban } from "@/lib/iban";
import { listTool, writeTool, type McpArea, type McpContext } from "@/lib/mcp/run";
import { accountOf, byName, changed, checked, currency, day, done, found, id, insertedOnce, listInput, minor, money, named, notInFuture, page, signedAmount, today, undoEvent, version } from "@/lib/mcp/run";

const type = z.enum(["checking", "savings", "cash", "credit", "investment", "wallet", "other"]);
const href = "/money/accounts";

async function assertEmpty(context: McpContext, accountId: string) {
  const evidence = await loadBalanceEvidence(context.supabase, context.workspace.id, new Date().toISOString());
  const [account] = resolveBalances(evidence.accounts.filter(row => row.id === accountId), evidence.snapshots, evidence.ledger, evidence.asOf, context.workspace.timezone);
  if (account?.balance.status === "ambiguous") throw new Error("Settle this account's balance before archiving it");
  if (account && BigInt(account.balance.amount_minor ?? "0") !== 0n) throw new Error("This account still holds money. Move it with accounts_set_balance or a transfer first, or let the owner archive it in Moneo");
}

export const accounts: McpArea = {
  accounts_list: listTool({ description: "Accounts with the version each edit needs, archived ones included", input: listInput, scopes: ["accounts"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("accounts").select("id, name, type, currency_code, version, archived_at").eq("workspace_id", workspace.id).order("name").order("id").range(from, to));
      return { accounts: rows, nextCursor };
    } }),
  accounts_create: writeTool({ description: "Add an account. Set what it holds with accounts_set_balance", input: z.object({ name: named, type, currency }).strict(), scopes: ["accounts"],
    plan: async (input, { supabase, workspace }) => {
      minor("0", input.currency);
      return { title: `Add the ${input.currency} account ${input.name}`, detail: input.type, href,
        run: async requestId => {
          insertedOnce(await supabase.from("accounts").insert({ id: requestId, workspace_id: workspace.id, name: input.name, type: input.type, currency_code: input.currency }));
          return { data: { account_id: requestId, version: 1 }, undo: [{ tool: "accounts_edit", input: { account_id: requestId, version: 1, archived: true } }] };
        } };
    } }),
  accounts_edit: writeTool({ description: "Rename an account, change its type, or archive or restore it. An account that still holds money cannot be archived here",
    input: z.object({ account_id: id, version, name: named.optional(), type: type.optional(), archived: z.boolean().optional() }).strict(), scopes: ["accounts"],
    plan: async ({ account_id, version: expected, ...fields }, context) => {
      const patch = changed(fields);
      const account = found(await context.supabase.from("accounts").select("name").eq("workspace_id", context.workspace.id).eq("id", account_id).maybeSingle(), "Account");
      if (patch.archived) await assertEmpty(context, account_id);
      return { title: patch.archived === undefined ? `Change the account ${account.name}` : `${patch.archived ? "Archive" : "Restore"} the account ${account.name}`,
        detail: [patch.name && `Name: ${patch.name}`, patch.type && `Type: ${patch.type}`].filter(Boolean).join(" · "), href,
        run: async requestId => {
          done(await context.supabase.rpc("edit_money_metadata", { p_entity_type: "account", p_id: account_id, p_expected_version: expected, p_patch: patch, p_request_id: requestId }));
          return { data: { account_id }, undo: [await undoEvent(context, "undo_money_metadata", "money_metadata_events", requestId, "accounts", account_id)] };
        } };
    } }),
  accounts_set_balance: writeTool({ description: "Record what an account held on a date. Negative for an overdraft or money owed", input: z.object({ account: byName, balance: signedAmount, as_of: day.optional() }).strict(), scopes: ["accounts"],
    plan: async (input, context) => {
      const account = await accountOf(context, input.account), amount = minor(input.balance, account.currency_code), date = notInFuture(context, input.as_of ?? today(context));
      return { title: `Set the ${account.name} balance to ${money(context, amount, account.currency_code)}`, detail: date, href,
        run: async requestId => {
          const latest = await context.supabase.from("balance_snapshots").select("id, version").eq("workspace_id", context.workspace.id).eq("account_id", account.id).neq("id", requestId)
            .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
          done(latest);
          done(await context.supabase.rpc("record_manual_balance", { p_account_id: account.id, p_amount_minor: amount.toString(), p_date: date, p_reviewed: false, p_covered_transactions: null,
            p_expected_snapshot_id: latest.data?.id ?? null, p_expected_version: latest.data?.version ?? 0, p_request_id: requestId }));
          return { data: { account_id: account.id, balance_minor: amount.toString(), currency_code: account.currency_code, as_of: date },
            undo: [{ rpc: "undo_manual_balance", args: { p_snapshot_id: requestId, p_expected_version: 1, p_expected_latest_id: requestId, p_expected_latest_version: 1 } }] };
        } };
    } }),
  accounts_own_ibans: listTool({ description: "IBANs of the owner's other accounts, used to spot transfers between them", input: z.object({}).strict(), scopes: ["accounts"],
    run: async (_input, { supabase, workspace }) => ({ ibans: checked(await supabase.from("own_account_identifiers").select("id, iban, label, account_id, confirmed").eq("workspace_id", workspace.id).order("label").limit(200)) }) }),
  accounts_add_own_iban: writeTool({ description: "Save the IBAN of another account the owner has, so payments to it count as transfers", input: z.object({ iban: z.string().trim().min(5).max(60), label: named, account: byName.optional() }).strict(), scopes: ["accounts", "transactions"],
    plan: async (input, context) => {
      const iban = normalizeIban(input.iban);
      if (!iban) throw new Error("This IBAN is not valid");
      const account = input.account ? await accountOf(context, input.account) : null;
      return { title: `Save ${input.label} as one of your own accounts`, detail: `Ends in ${iban.slice(-4)}`, href: `${href}#own-accounts`,
        run: async requestId => {
          insertedOnce(await context.supabase.from("own_account_identifiers").insert({ id: requestId, workspace_id: context.workspace.id, iban, account_id: account?.id ?? null, label: input.label }), "That IBAN is already saved");
          const { linked, marked } = await linkOwnTransfers(context.supabase, context.workspace.id, { locale: context.workspace.locale, timezone: context.workspace.timezone, now: new Date() });
          return { data: { iban_id: requestId, transfers_found: linked + marked }, undo: [{ tool: "accounts_remove_own_iban", input: { iban_id: requestId } }] };
        } };
    } }),
  accounts_remove_own_iban: writeTool({ description: "Forget a saved IBAN of the owner's. Transfers already found stay", input: z.object({ iban_id: id }).strict(), scopes: ["accounts", "transactions"],
    plan: async ({ iban_id }, { supabase, workspace }) => {
      const saved = found(await supabase.from("own_account_identifiers").select("iban, label, account_id").eq("workspace_id", workspace.id).eq("id", iban_id).maybeSingle(), "IBAN");
      const { iban, label, account_id } = saved;
      if (!iban) throw new Error("This one has no IBAN saved");
      return { title: `Forget ${label}`, detail: `Ends in ${iban.slice(-4)}`, href: `${href}#own-accounts`,
        run: async () => {
          done(await supabase.from("own_account_identifiers").delete().eq("workspace_id", workspace.id).eq("id", iban_id));
          return { undo: [{ tool: "accounts_add_own_iban", input: { iban, label, ...(account_id ? { account: account_id } : {}) } }] };
        } };
    } }),
  accounts_find_transfers: writeTool({ description: "Look for payments between the owner's own accounts and mark them as transfers", input: z.object({}).strict(), scopes: ["accounts", "transactions"],
    plan: async (_input, context) => ({ title: "Find transfers between your own accounts", href: "/money/transactions",
      run: async () => ({ data: await linkOwnTransfers(context.supabase, context.workspace.id, { locale: context.workspace.locale, timezone: context.workspace.timezone, now: new Date() }) }) }) }),
};
