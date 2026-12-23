import { daysBetween } from "@/lib/finance/calendar";
import type { RawContext } from "@/lib/bank/raw-context";
import { looksLikePerson, normalizeName, normalizeText, type IdentityKind } from "./identity";

export type Meaning = "earned" | "back" | "neither";
export const MEANING_LABELS = { earned: "Earned", back: "Money back", neither: "Doesn’t count", unsure: "Not sure" } as const satisfies Record<Meaning | "unsure", string>;
export type Payment = { id: string; amountMinor: bigint; currency: string; date: string; description: string; payee: string | null; payeeName: string | null; payeeKind: IdentityKind | null;
  category: string | null; categoryFrom: "owner" | "ai" | "source"; refundedMinor?: bigint; facts?: Pick<RawContext, "payment_type" | "bank_code" | "bank_sub_code" | "counterparty_name"> | null };
export type Reading = { id: string; meaning: Meaning | "unsure"; refundOf?: string };

const word = (pattern: string) => new RegExp(`(?:^| )(?:${pattern})`);
const RETURNED = word("rucklastschrift|rucklast|ruckbuchung|ruckgabe lastschrift|nicht eingelost|payment return|returned payment|returned transfer|bounced|chargeback|reversal|storno|stornierung|reversed");
const BACK = word("\\w*erstattung|refund|ruckerstattung|ruckzahlung|ruckzahl|retoure|rucksendung|money back|cashback|reimburse|auslagen|spesen|kaution|mietkaution|deposit return|uberzahlung|guthaben|abrechnungsguthaben|credit note|gutschrift retoure|rembours");
const PAYOUT = word("payout|auszahlung|verkauf|sold|sale of|erlos|proceeds");
const EARNED = word("gehalt|lohn|gage|entgelt|besoldung|bezuge|salary|payroll|wage|stipend|pension|rente\\b|rentenzahlung|bafog|kindergeld|elterngeld|arbeitslosengeld|burgergeld|wohngeld|krankengeld|honorar|dividend|ausschuttung|zins|interest|bonus|provision|commission|royalt");
const INCOME_CATEGORY = /\b(income|salary|wages?|pension|dividends?|interest|gehalt|lohn|einkommen|einnahmen?|einkunfte|zinsen)\b/;
const EARNED_CODES = new Set(["SALA", "PENS", "BENE", "DVID", "INTR", "GOVT", "SSBE"]);

const LOOK_BACK_DAYS = 400, BOUNCE_DAYS = 14, RECENT_DAYS = 45, PARTIAL_DAYS = 120, REGULAR_MONTHS = 3;
const NAME_LENGTH = 4;

function isIncomeCategory(name: string | null) {
  return !!name && INCOME_CATEGORY.test(normalizeText(name));
}

function regular(dates: string[]) {
  const months = [...new Set(dates.map(date => date.slice(0, 7)))].sort();
  const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
  let run = 1;
  for (let position = 1; position < months.length; position++) {
    run = index(months[position] ?? "") - index(months[position - 1] ?? "") === 1 ? run + 1 : 1;
    if (run >= REGULAR_MONTHS) return true;
  }
  return false;
}

export function readPayments(payments: Payment[], answers: ReadonlyMap<string, Meaning>): Reading[] {
  const sorted = [...payments].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const out = sorted.filter(payment => payment.amountMinor < 0n), incoming = sorted.filter(payment => payment.amountMinor > 0n);
  const left = new Map(out.map(payment => [payment.id, -payment.amountMinor - (payment.refundedMinor ?? 0n)]));
  const remaining = (payment: Payment) => left.get(payment.id) ?? 0n;
  const paidTo = Map.groupBy(out.filter(payment => payment.payee), payment => payment.payee ?? "");
  const names = new Map<string, string>();
  for (const payment of out) {
    const name = payment.payeeName && payment.payeeKind !== "person" ? normalizeName(payment.payeeName) : "";
    if (payment.payee && name.length >= NAME_LENGTH) names.set(name, payment.payee);
  }
  const longestFirst = [...names].sort((a, b) => b[0].length - a[0].length);
  const receivedFrom = Map.groupBy(incoming.filter(payment => payment.payee), payment => payment.payee ?? "");
  const returnedBy = new Map<string, bigint>();

  const read = (payment: Payment): Reading => {
    const text = normalizeText(`${payment.description} ${payment.facts?.counterparty_name ?? ""}`);
    const codes = [payment.facts?.bank_code, payment.facts?.bank_sub_code].flatMap(code => (code ?? "").toUpperCase().split(/[^A-Z]+/));
    const says = (meaning: Reading["meaning"], refundOf?: string): Reading => {
      if (refundOf) left.set(refundOf, (left.get(refundOf) ?? 0n) - payment.amountMinor);
      return { id: payment.id, meaning, ...(refundOf ? { refundOf } : {}) };
    };
    const earlier = (rows: Payment[], days: number) => rows.filter(row => row.currency === payment.currency && row.date <= payment.date && daysBetween(row.date, payment.date) <= days);
    const mentioned = longestFirst.find(([name]) => ` ${text} `.includes(` ${name} `))?.[1];
    const payee = payment.payee && paidTo.has(payment.payee) ? payment.payee : mentioned ?? payment.payee;
    const purchases = earlier(payee ? paidTo.get(payee) ?? [] : [], LOOK_BACK_DAYS);
    const backWords = BACK.test(text), returned = RETURNED.test(text);

    if (returned) {
      const bounced = earlier(out, BOUNCE_DAYS).filter(row => remaining(row) === payment.amountMinor);
      const same = bounced.filter(row => row.payee && row.payee === payee);
      const [only, another] = same.length ? same : bounced;
      return says("back", only && !another ? only.id : undefined);
    }
    const answer = payment.payee ? answers.get(payment.payee) : undefined;
    const spentHere = purchases.reduce((sum, row) => sum - row.amountMinor, 0n) - (payee ? returnedBy.get(payee) ?? 0n : 0n);
    const purchase = () => {
      const exact = purchases.filter(row => remaining(row) === payment.amountMinor && -row.amountMinor === payment.amountMinor);
      const recent = exact.filter(row => daysBetween(row.date, payment.date) <= RECENT_DAYS);
      if (exact.length === 1) return exact[0]?.id;
      if (recent.length) return recent.at(-1)?.id;
      const open = earlier(purchases, PARTIAL_DAYS).filter(row => remaining(row) >= payment.amountMinor);
      return backWords && !exact.length && open.length === 1 ? open[0]?.id : undefined;
    };
    const cameBack = () => {
      if (payee) returnedBy.set(payee, (returnedBy.get(payee) ?? 0n) + payment.amountMinor);
      return says("back", payment.payeeKind === "person" && payee === payment.payee ? undefined : purchase());
    };

    if (backWords) return cameBack();
    if (payment.categoryFrom === "owner" && payment.category) return isIncomeCategory(payment.category) ? says("earned") : cameBack();
    if (EARNED.test(text) || codes.some(code => EARNED_CODES.has(code)) || payment.facts?.payment_type === "fee_interest") return says("earned");
    if (answer) return answer === "back" ? cameBack() : says(answer);
    if (isIncomeCategory(payment.category) && (payment.categoryFrom !== "ai" || !looksLikePerson(payment.payeeName ?? ""))) return says("earned");
    if (payment.facts?.payment_type === "cash" || payment.payeeKind === "own_account" || payment.payeeKind === "internal") return says("neither");
    if (PAYOUT.test(text)) return says("unsure");
    if (spentHere >= payment.amountMinor && !(payment.payeeKind !== "person" && regular((receivedFrom.get(payment.payee ?? "") ?? []).map(row => row.date)))) return cameBack();
    if (payment.payeeKind === "merchant" && !purchases.length && regular((receivedFrom.get(payment.payee ?? "") ?? []).map(row => row.date))) return says("earned");
    return says("unsure");
  };
  return incoming.map(read);
}
