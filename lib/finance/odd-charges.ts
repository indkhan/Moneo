import { displayFormat } from "@/lib/display-format";
import { daysBefore } from "@/lib/finance/calendar";
import type { Evidence, Finding } from "@/lib/finance/finding";
import { formatMoney } from "@/lib/finance/format";
import { minorDigits } from "@/lib/finance/fx";
import { median, reviewed, type LedgerRow } from "@/lib/finance/ledger-rows";
import { absMinor } from "@/lib/finance/minor";

const evidenceRow = (row: LedgerRow): Evidence["transactions"][number] => ({ id: row.id, date: row.date, description: row.description.slice(0, 120), amountMinor: row.amountMinor.toString(), currency: row.currency });
const txLink = (id: string) => `/money/transactions?transaction=${id}`;

const FEE = /\b(?:fee|fees|commission|overdraft|penalty|late charge|interest charge|atm|service charge)\b/i;
export function oddCharges(rows: LedgerRow[], today: string, locale?: string): Finding[] {
  const day = displayFormat(locale ?? "en-GB").dayMonth;
  const findings: Finding[] = [];
  const spend = rows.filter(row => reviewed(row) && row.amountMinor < 0n);
  const wording = (row: LedgerRow) => row.description.toLowerCase().replace(/\d{4,}/g, "").replace(/\s+/g, " ").trim();
  const key = (row: LedgerRow) => [row.accountId, row.currency, row.amountMinor, wording(row)].join("|"), payee = (row: LedgerRow) => row.payee ?? wording(row);
  for (const group of Map.groupBy(spend, key).values()) {
    const sorted = group.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    for (let index = 1; index < sorted.length; index++) {
      const a = sorted[index - 1], b = sorted[index];
      if (!a || !b || Date.parse(b.date) - Date.parse(a.date) > 86_400_000) continue;
      findings.push({ kind: "finding", conflictKey: `duplicate:${a.id}:${b.id}`, title: `Possible duplicate: ${a.description.slice(0, 60)}`,
        detail: `Same ${formatMoney(absMinor(a.amountMinor), a.currency, locale)} charge on ${day(a.date)} and ${day(b.date)}`,
        evidence: { facts: [{ label: "Amount", value: formatMoney(absMinor(a.amountMinor), a.currency, locale) }], transactions: [a, b].map(evidenceRow), links: [a, b].map((row, n) => ({ label: `Charge ${n + 1}`, href: txLink(row.id) })) },
        payload: { severity: "high", transactionIds: [a.id, b.id] }, confidence: 70 });
    }
  }
  const since = daysBefore(today, 90);
  const fees = rows.filter(row => row.status === "posted" && row.amountMinor < 0n && row.date >= since && FEE.test(row.description));
  for (const currency of [...new Set(fees.map(row => row.currency))].sort()) {
    const items = fees.filter(row => row.currency === currency), total = items.reduce((sum, row) => sum - row.amountMinor, 0n);
    findings.push({ kind: "finding", conflictKey: `fees:${currency}`, title: `${items.length === 1 ? "1 fee or charge" : `${items.length} fees and charges`}: ${formatMoney(total, currency, locale)} in 90 days`,
      detail: "Fees, interest or ATM charges in the last 90 days.",
      evidence: { facts: [{ label: "Total", value: formatMoney(total, currency, locale) }, { label: "Count", value: String(items.length) }, { label: "Since", value: since }],
        transactions: items.slice(0, 8).map(evidenceRow), links: [{ label: "Search fees", href: "/money/transactions?q=fee" }] },
      payload: { severity: "medium", transactionIds: items.slice(0, 50).map(row => row.id) }, confidence: 75 });
  }
  const recentFrom = daysBefore(today, 45);
  for (const row of spend.filter(row => row.date >= recentFrom)) {
    const earlier = spend.filter(peer => peer.currency === row.currency && peer.date < row.date);
    if (earlier.some(peer => payee(peer) === payee(row) && peer.amountMinor * 10n <= row.amountMinor * 6n)) continue;
    const peers = earlier.filter(peer => peer.accountId === row.accountId).map(peer => -peer.amountMinor);
    if (peers.length < 10) continue;
    const typical = median(peers), amount = -row.amountMinor;
    if (typical <= 0n || amount < typical * 4n || amount - typical < 50n * 10n ** BigInt(minorDigits(row.currency))) continue;
    findings.push({ kind: "finding", conflictKey: `large:${row.id}`, title: `Unusually large: ${row.description.slice(0, 60)}`,
      detail: `${formatMoney(amount, row.currency, locale)} on ${day(row.date)}, ${amount / typical}× your usual ${formatMoney(typical, row.currency, locale)}`,
      evidence: { facts: [{ label: "Amount", value: formatMoney(amount, row.currency, locale) }, { label: "Median", value: formatMoney(typical, row.currency, locale) }],
        transactions: [evidenceRow(row)], links: [{ label: "Transaction", href: txLink(row.id) }] },
      payload: { severity: "low", transactionIds: [row.id] }, confidence: 55 });
  }
  return findings;
}
