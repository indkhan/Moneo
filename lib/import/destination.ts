import { alignPayments, alreadyKnown, type BankPayment } from "@/lib/bank/align";
import { accountWithIban, accountWithSamePayments, knownPayments, loadRegister, ownIbans } from "@/lib/bank/accounts";
import type { Db } from "@/lib/database";
import { inspectRows, type ImportMapping, type MappedRow, type SourceRow } from "./csv";
import { fileRawRows } from "./facts";
import { routesOf } from "./propose";

export type FileAccount = { accountName: string; currencyCode: string; rows: number; already: number; known: boolean };

const routeKey = (row: { accountName: string; currencyCode: string }) => JSON.stringify([row.accountName, row.currencyCode]);
const payment = (row: MappedRow): BankPayment => ({ id: row.externalId ?? "", date: row.postedOn, amountMinor: row.amountMinor, description: row.description });
const posted = (rows: MappedRow[]) => rows.filter(row => row.status === "posted");
const firstDay = (rows: MappedRow[]) => rows.map(row => row.postedOn).sort()[0] ?? "";

export async function fileAccounts(db: Db, workspaceId: string, rows: SourceRow[], mapping: ImportMapping, iban: string | null, choose: boolean) {
  const register = await loadRegister(db, workspaceId), open = register.accounts.filter(account => !account.archived_at);
  const single = (name: string, currency: string) => { const named = open.filter(account => account.name === name && account.currency_code === currency); return named.length === 1 ? named[0] : undefined; };
  const groups = Map.groupBy(posted(inspectRows(rows, mapping).mapped), routeKey), renamed = new Map<string, string>(), accounts: FileAccount[] = [], taken = new Set<string>();
  for (const route of routesOf(mapping, iban)) {
    const group = groups.get(routeKey(route)) ?? [], payments = group.map(payment);
    const free = open.filter(account => account.currency_code === route.currencyCode && !taken.has(account.id)).map(account => account.id);
    const accountId = (choose ? accountWithIban(register, route.iban, route.currencyCode) : null) ?? (single(route.accountName, route.currencyCode) ?? (choose ? single(mapping.accountName, route.currencyCode) : undefined))?.id ?? (choose ? await accountWithSamePayments(db, workspaceId, free, payments) : null);
    const account = open.find(item => item.id === accountId), target = account && single(account.name, account.currency_code);
    if (target) { taken.add(target.id); renamed.set(routeKey(route), target.name); }
    accounts.push({ accountName: target?.name ?? route.accountName, currencyCode: route.currencyCode, rows: group.length, known: !!target,
      already: target && group.length ? alreadyKnown(payments, await knownPayments(db, workspaceId, target.id, firstDay(group))) : 0 });
  }
  const name = (route: { accountName: string; currencyCode: string }) => renamed.get(routeKey(route)) ?? route.accountName;
  return { accounts, choices: open.map(account => ({ name: account.name, currencyCode: account.currency_code })),
    mapping: { ...mapping, accountName: name(mapping), ...(mapping.accountRoutes ? { accountRoutes: mapping.accountRoutes.map(route => ({ ...route, accountName: name(route) })) } : {}) } };
}

export async function continueAccounts(db: Db, workspaceId: string, rows: MappedRow[], accountIds: ReadonlyMap<string, string>) {
  const continued = new Map<MappedRow, MappedRow>();
  for (const [route, group] of Map.groupBy(posted(rows), routeKey)) {
    const accountId = accountIds.get(route), known = accountId ? await knownPayments(db, workspaceId, accountId, firstDay(group)) : [];
    if (!known.length) continue;
    alignPayments(group.map(payment), known).forEach((aligned, index) => {
      const row = group[index];
      if (row) continued.set(row, { ...row, postedOn: aligned.date, description: aligned.description, externalId: aligned.id || undefined });
    });
  }
  return rows.map(row => continued.get(row) ?? row);
}

export async function saveFileFacts(db: Db, workspaceId: string, importId: string, rows: MappedRow[], mapping: ImportMapping, accountIds: ReadonlyMap<string, string>, iban: string | null) {
  const register = await loadRegister(db, workspaceId), own = ownIbans(register);
  for (const route of routesOf(mapping, iban)) {
    const accountId = accountIds.get(routeKey(route));
    if (!route.iban || !accountId) continue;
    own.add(route.iban);
    if (register.banks.some(row => row.iban === route.iban)) continue;
    const saved = register.declared.some(row => row.iban === route.iban)
      ? await db.from("own_account_identifiers").update({ account_id: accountId }).eq("workspace_id", workspaceId).eq("iban", route.iban).is("account_id", null)
      : await db.from("own_account_identifiers").upsert({ workspace_id: workspaceId, iban: route.iban, account_id: accountId, label: route.accountName, confirmed: true }, { onConflict: "workspace_id,iban", ignoreDuplicates: true });
    if (saved.error) throw new Error(saved.error.message);
  }
  const facts = fileRawRows(workspaceId, importId, rows, mapping, own);
  for (let offset = 0; offset < facts.length; offset += 500) {
    const saved = await db.from("bank_transaction_raw").upsert(facts.slice(offset, offset + 500), { onConflict: "import_id,row_number", ignoreDuplicates: true });
    if (saved.error) throw new Error(saved.error.message);
  }
}
