import type { RateBook } from "./fx";
import { absMinor } from "./minor";

export type Payback = { amountMinor: bigint; currencyCode: string; postedOn: string };
export type PaybackPart = { share: PersonLine; amountMinor: bigint; shareMinor: bigint };
const ROUNDING_PERCENT = 5n;
const MOST_LINES_TO_COMBINE = 12;
const near = (paid: bigint, value: bigint) => absMinor(paid - value) * 100n <= value * ROUNDING_PERCENT;
export function paybackValue(line: PersonLine, payment: Payback, book: RateBook): bigint {
  const open = BigInt(line.openMinor) * (payment.amountMinor < 0n ? -1n : 1n);
  if (open <= 0n) return 0n;
  if (isLoanLine(line) && (line.valuedOn > payment.postedOn || line.currencyCode !== payment.currencyCode)) return 0n;
  return line.currencyCode === payment.currencyCode ? open : book.convert(open, line.currencyCode, payment.postedOn) ?? 0n;
}
export function settledBy(line: PersonLine, payment: Payback, amountMinor: bigint, book: RateBook): bigint {
  if (line.currencyCode === payment.currencyCode) return amountMinor;
  const open = absMinor(BigInt(line.openMinor)), value = paybackValue(line, payment, book);
  if (value <= 0n) return 0n;
  if (amountMinor >= value || near(amountMinor, value)) return open;
  const part = (amountMinor * open * 2n + value) / (value * 2n);
  return part > 0n ? part : 1n;
}
export function linesPaidBack(lines: PersonLine[], payment: Payback, book: RateBook): PersonLine[] {
  const open = lines.map(line => ({ line, value: paybackValue(line, payment, book) })).filter(item => item.value > 0n)
    .sort((a, b) => a.line.postedOn.localeCompare(b.line.postedOn) || a.line.id.localeCompare(b.line.id));
  const paid = absMinor(payment.amountMinor), sum = (items: typeof open) => items.reduce((total, item) => total + item.value, 0n);
  const same = open.filter(item => item.line.currencyCode === payment.currencyCode);
  const exact = same.find(item => item.value === paid) ?? (sum(open) === paid ? null : open.find(item => !same.includes(item) && near(paid, item.value)));
  if (exact) return [exact.line];
  if (sum(open) <= paid) return open.map(item => item.line);
  const combined = combination(same.slice(0, MOST_LINES_TO_COMBINE), paid);
  if (combined) return combined.map(item => item.line);
  const covering: PersonLine[] = [];
  let left = paid;
  for (const item of open) { if (left <= 0n) break; covering.push(item.line); left -= item.value; }
  return covering;
}
function combination<Item extends { value: bigint }>(items: Item[], wanted: bigint): Item[] | null {
  let best: Item[] | null = null;
  const search = (from: number, left: bigint, chosen: Item[]) => {
    if (left === 0n) { if (!best || chosen.length < best.length) best = chosen; return; }
    if (best && chosen.length + 1 >= best.length) return;
    for (let index = from; index < items.length; index++) {
      const item = items[index];
      if (item && item.value <= left) search(index + 1, left - item.value, [...chosen, item]);
    }
  };
  search(0, wanted, []);
  return best;
}
export function paybackParts(lines: PersonLine[], payment: Payback, remainingMinor: bigint, book: RateBook): PaybackPart[] {
  let left = absMinor(remainingMinor);
  return lines.flatMap(share => {
    const value = paybackValue(share, payment, book);
    if (value <= 0n || left <= 0n) return [];
    const foreign = share.currencyCode !== payment.currencyCode, amountMinor = left < value || (foreign && near(left, value)) ? left : value;
    left -= amountMinor;
    return [{ share, amountMinor, shareMinor: settledBy(share, payment, amountMinor, book) }];
  });
}

export type ExpensePerson = { id: string; name: string };
export type SharedExpenseShare = {
  id: string;
  personId: string;
  personName: string;
  transactionId: string;
  transactionVersion: number;
  description: string;
  postedOn: string;
  currencyCode: string;
  originalMinor: string;
  openMinor: string;
};
export type PersonLoan = Omit<SharedExpenseShare, "transactionId" | "transactionVersion"> & { loanVersion: number; valuedOn: string };
export type PersonLine = SharedExpenseShare | PersonLoan;
export const isLoanLine = (line: PersonLine): line is PersonLoan => "loanVersion" in line;
export type SharedPaybackReview = {
  paymentId: string;
  paymentVersion: number;
  personId: string | null;
  candidatePersonIds: string[];
  suggestedShareIds: string[];
  description: string;
  postedOn: string;
  currencyCode: string;
  amountMinor: string;
  remainingMinor: string;
  status: "pending" | "confirmed" | "unrelated" | "needs_fix";
};
export type SharedPaybackAllocation = {
  id: string;
  paymentId: string;
  paymentVersion: number;
  shareId: string;
  amountMinor: string;
  currencyCode: string;
  settledMinor: string;
  settledCurrency: string;
  description: string;
  postedOn: string;
};
export type LoanRepayment = SharedPaybackAllocation & { wealthEventId: string; loanVersion: number };
export const isLoanRepayment = (link: SharedPaybackAllocation | LoanRepayment): link is LoanRepayment => "wealthEventId" in link;
export type SharedPaybackDecision = {
  paymentId: string;
  paymentVersion: number;
  requestId: string;
} & (
  | {
      kind: "confirm";
      shares: { shareId: string; transactionVersion: number; amountMinor: string; shareMinor?: string }[];
      loans?: { itemId: string; amountMinor: string }[];
      payerPersonId?: string;
      rememberSenderAs?: string;
    }
  | { kind: "unrelated" }
);
export type SharedPeopleMovement = {
  personId: string;
  currencyCode: string;
  postedOn: string;
  deltaMinor: string;
  source: "purchase" | "refund" | "payback";
  sourceTransactionId: string;
  shareId: string | null;
};
export type SharedPaybackSuggestion = {
  paymentId: string;
  paymentVersion: number;
  personId: string | null;
  candidatePersonIds: string[];
  suggestedShareIds: string[];
};
