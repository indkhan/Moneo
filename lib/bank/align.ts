import { daysBetween } from "@/lib/finance/calendar";

export type BankPayment = { id: string; date: string; amountMinor: bigint; description: string };
export type KnownPayment = { postedOn: string; amountMinor: bigint; description: string; bankIds: string[]; storedIds: string[]; from: string; to: string };
type Emitted = Pick<BankPayment, "id" | "date" | "description">;

const SAME_ID_DAYS = 10;
const SAME_PAYMENT_DAYS = 3;
const OVERLAP = { payments: 5, amounts: 3, share: 0.6 };

const words = (text: string) => new Set(text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu));
function likeness(a: string, b: string) {
  const left = words(a), right = words(b);
  return left.size && right.size ? [...left].filter(word => right.has(word)).length / Math.min(left.size, right.size) : 0;
}

function pairUp<A extends { amountMinor: bigint }, B extends { amountMinor: bigint }>(left: A[], right: B[], distance: (a: A, b: B) => number | null) {
  const byAmount = Map.groupBy(right, item => item.amountMinor);
  const options = left.flatMap(a => (byAmount.get(a.amountMinor) ?? []).flatMap(b => { const far = distance(a, b); return far === null ? [] : [{ a, b, far }]; })).sort((one, two) => one.far - two.far);
  const pairs = new Map<A, B>(), taken = new Set<B>();
  for (const { a, b } of options) if (!pairs.has(a) && !taken.has(b)) { pairs.set(a, b); taken.add(b); }
  return { pairs, taken };
}

export function alignPayments(payments: BankPayment[], known: KnownPayment[], asked: { from?: string; to?: string } = {}): Emitted[] {
  const dates = payments.map(payment => payment.date).sort(), first = asked.from ?? dates[0] ?? "", last = asked.to ?? dates.at(-1) ?? "";
  const byId = pairUp(payments.filter(payment => payment.id), known, (payment, row) => {
    const apart = daysBetween(payment.date, row.postedOn);
    return row.bankIds.includes(payment.id) && apart <= SAME_ID_DAYS ? apart : null;
  });
  const sent = new Set(payments.map(payment => payment.id).filter(Boolean));
  const open = known.filter(row => !byId.taken.has(row) && !row.bankIds.some(id => sent.has(id)));
  const byContent = pairUp(payments.filter(payment => !byId.pairs.has(payment)), open, (payment, row) => {
    const apart = daysBetween(payment.date, row.postedOn);
    if (apart > SAME_PAYMENT_DAYS) return null;
    const alike = likeness(payment.description, row.description);
    const bothCover = payment.date >= row.from && payment.date <= row.to && row.postedOn >= first && row.postedOn <= last;
    return apart === 0 || alike === 1 || bothCover ? apart + (1 - alike) / 2 : null;
  });
  const idCount = Map.groupBy(payments.filter(payment => payment.id), payment => payment.id);
  const stored = new Set(known.flatMap(row => row.storedIds));
  const emitted = payments.map((payment): Emitted => {
    const row = byId.pairs.get(payment) ?? byContent.pairs.get(payment);
    const unchanged = row && row.storedIds.includes(payment.id) && row.postedOn === payment.date && row.description === payment.description;
    if (row && !unchanged) return { id: "", date: row.postedOn, description: row.description };
    const reused = !row && stored.has(payment.id) || (idCount.get(payment.id)?.length ?? 0) > 1;
    return { id: reused ? "" : payment.id, date: payment.date, description: payment.description };
  });
  const content = (row: { date: string; description: string }, amountMinor: bigint) => JSON.stringify([row.date, amountMinor.toString(), row.description]);
  const already = new Set(known.map(row => content({ date: row.postedOn, description: row.description }, row.amountMinor)));
  const keys = emitted.map((row, index) => content(row, payments[index]?.amountMinor ?? 0n));
  const counted = new Set(keys.filter((key, index) => {
    const payment = payments[index];
    return !emitted[index]?.id || already.has(key) && payment && !byId.pairs.has(payment);
  }));
  return emitted.map((row, index) => counted.has(keys[index] ?? "") ? { ...row, id: "" } : row);
}

export function alreadyKnown(payments: BankPayment[], known: KnownPayment[]) {
  const content = (date: string, amountMinor: bigint, description: string) => JSON.stringify([date, amountMinor.toString(), description]);
  const left = new Map<string, number>();
  for (const row of known) { const key = content(row.postedOn, row.amountMinor, row.description); left.set(key, (left.get(key) ?? 0) + 1); }
  return alignPayments(payments, known).filter((row, index) => {
    const key = content(row.date, payments[index]?.amountMinor ?? 0n, row.description), open = left.get(key) ?? 0;
    left.set(key, open - 1);
    return open > 0;
  }).length;
}

export function samePayments(payments: BankPayment[], known: Pick<KnownPayment, "postedOn" | "amountMinor">[]) {
  const range = (dates: string[]) => { const sorted = dates.sort(); return [sorted[0] ?? "", sorted.at(-1) ?? ""] as const; };
  const [bankFrom, bankTo] = range(payments.map(payment => payment.date)), [knownFrom, knownTo] = range(known.map(row => row.postedOn));
  const ours = payments.filter(payment => payment.date >= knownFrom && payment.date <= knownTo), theirs = known.filter(row => row.postedOn >= bankFrom && row.postedOn <= bankTo);
  const { pairs } = pairUp(ours, theirs, (payment, row) => { const apart = daysBetween(payment.date, row.postedOn); return apart <= SAME_PAYMENT_DAYS ? apart : null; });
  const amounts = new Set([...pairs.keys()].map(payment => payment.amountMinor));
  const enough = pairs.size >= OVERLAP.payments && amounts.size >= OVERLAP.amounts && pairs.size >= OVERLAP.share * Math.max(ours.length, theirs.length);
  return enough ? pairs.size : 0;
}
