import type { ReadonlyDb } from "@/lib/database";
import type { StoredRate } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import type { PersonLine } from "@/lib/finance/shared-expense-types";

export async function loadPaybackRates(db: ReadonlyDb, workspaceId: string, payment: { currencyCode: string; postedOn: string }, lines: PersonLine[]): Promise<StoredRate[]> {
  return lines.some(line => line.currencyCode !== payment.currencyCode) ? loadRates(db, workspaceId, payment.currencyCode, { from: payment.postedOn, to: payment.postedOn }) : [];
}
