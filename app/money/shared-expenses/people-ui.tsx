import type { ReactNode } from "react";
import type { RateBook } from "@/lib/finance/fx";
import { type PersonLine, paybackParts, paybackValue, settledBy, type Payback, type PaybackPart, isLoanLine, type ExpensePerson, type SharedExpenseShare, type SharedPaybackReview } from "@/lib/finance/paybacks";
import { formatInputAmount, parseManualAmount } from "@/lib/finance/format";
import { absMinor } from "@/lib/finance/minor";

const TONES = [
  { avatar: "bg-chart-input/15 text-chart-input", bar: "bg-chart-input" },
  { avatar: "bg-chart-output/15 text-chart-output", bar: "bg-chart-output" },
  { avatar: "bg-ai-soft text-ai", bar: "bg-ai" },
  { avatar: "bg-warning-soft text-warning", bar: "bg-warning" },
  { avatar: "bg-success-soft text-success", bar: "bg-brand" },
] as const;
export const ME_BAR = "bg-foreground";
export function personTone(key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length] ?? TONES[0];
}
export function Avatar({ name, size = "md" }: { name: string; size?: "xs" | "sm" | "md" | "lg" }) {
  const initial = [...name.trim()][0]?.toUpperCase() ?? "?";
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${size === "xs" ? "size-5 text-[10px]" : size === "sm" ? "size-6 text-[11px]" : size === "lg" ? "size-11 text-base" : "size-9 text-sm"} ${personTone(name.trim().toLowerCase()).avatar}`}>{initial}</span>;
}
export function MeAvatar({ size = "md" }: { size?: "sm" | "md" }) {
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-foreground font-semibold text-background ${size === "sm" ? "size-6 text-[11px]" : "size-9 text-sm"}`}>You</span>;
}
export function ShareBar({ parts, label }: { parts: { key: string; minor: bigint; className: string }[]; label: string }) {
  const total = parts.reduce((sum, part) => sum + (part.minor > 0n ? part.minor : 0n), 0n);
  if (total <= 0n) return null;
  return <div role="img" aria-label={label} className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full">
    {parts.filter(part => part.minor > 0n).map(part => <span key={part.key} className={`h-full min-w-1 ${part.className}`} style={{ flexGrow: Number(part.minor), flexBasis: 0 }} />)}
  </div>;
}
const PILL = {
  owed: "bg-warning-soft text-warning",
  partial: "bg-warning-soft text-warning",
  paid: "bg-success-soft text-success",
  owe: "bg-ai-soft text-ai",
  quiet: "bg-muted text-muted-foreground",
} as const;
export function Pill({ tone, children }: { tone: keyof typeof PILL; children: ReactNode }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${PILL[tone]}`}>{children}</span>;
}

export const nameList = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export type ShareState = { kind: "open" | "partial" | "paid" | "youOwe"; originalMinor: bigint; openMinor: bigint; paidBackMinor: bigint };
export const personHref = (personId: string) => `/money/people?person=${personId}`;
export const lineHref = (line: PersonLine) => isLoanLine(line) ? personHref(line.personId) : `/money/transactions?transaction=${line.transactionId}`;
export function shareState(share: Pick<PersonLine, "originalMinor" | "openMinor">): ShareState {
  const originalMinor = absMinor(share.originalMinor);
  const openMinor = BigInt(share.openMinor);
  if (openMinor < 0n) return { kind: "youOwe", originalMinor, openMinor, paidBackMinor: originalMinor - openMinor };
  if (openMinor === 0n) return { kind: "paid", originalMinor, openMinor, paidBackMinor: originalMinor };
  const paidBackMinor = originalMinor > openMinor ? originalMinor - openMinor : 0n;
  return { kind: paidBackMinor > 0n ? "partial" : "open", originalMinor, openMinor, paidBackMinor };
}
export function evenShareAmounts(totalAbsMinor: bigint, peopleCount: number): { perPersonMinor: bigint; meMinor: bigint } {
  if (!Number.isSafeInteger(peopleCount) || peopleCount < 1) throw new Error("Add at least one person to split with");
  if (totalAbsMinor < 0n) throw new Error("Split the full amount");
  const perPersonMinor = totalAbsMinor / BigInt(peopleCount + 1);
  return { perPersonMinor, meMinor: totalAbsMinor - perPersonMinor * BigInt(peopleCount) };
}
export type PeopleParticipant = { name: string; personId: string | null; amount?: string };
export type PeopleSplitChild = { amount: string; categoryId: string | null; note: string; personId?: string; personName?: string };
export type PeopleSplitShare = { name: string; personId: string | null; amountMinor: bigint };
export function buildPeopleSplit(input: {
  totalAbsMinor: bigint;
  currency: string;
  withMe: boolean;
  meCategoryId: string | null;
  extraCategories?: { amount: string; categoryId: string | null }[];
  participants: PeopleParticipant[];
  people: ExpensePerson[];
}): { children: PeopleSplitChild[]; meMinor: bigint; shares: PeopleSplitShare[] } {
  if (input.participants.length < 1 || input.participants.length > 19) throw new Error("Add at least one person to split with");
  const seen = new Set<string>();
  const resolved = input.participants.map(participant => {
    const saved = participant.personId ? input.people.find(person => person.id === participant.personId) : undefined;
    const name = (saved?.name ?? participant.name).trim();
    if (!name) throw new Error("Name each person");
    const key = participant.personId ?? name.toLowerCase();
    if (seen.has(key)) throw new Error("Name each person once");
    seen.add(key);
    const typed = participant.amount?.trim().replace(/^-/, "") ?? "";
    if (!typed) return { name, personId: participant.personId, fixedMinor: null };
    let fixedMinor: bigint;
    try { fixedMinor = parseManualAmount(typed, input.currency); } catch { throw new Error(`Check the amount for ${name}`); }
    if (fixedMinor <= 0n) throw new Error(`Enter an amount above zero for ${name}`);
    return { name, personId: participant.personId, fixedMinor };
  });
  const restMinor = input.totalAbsMinor - resolved.reduce((sum, person) => sum + (person.fixedMinor ?? 0n), 0n);
  if (restMinor < 0n) throw new Error("That is more than the payment");
  const open = resolved.filter(person => person.fixedMinor === null).length, sharing = BigInt(open + (input.withMe ? 1 : 0));
  if (sharing === 0n && restMinor > 0n) throw new Error(`${formatInputAmount(restMinor, input.currency)} ${input.currency} left to share`);
  const eachMinor = sharing > 0n ? restMinor / sharing : 0n;
  if (open > 0 && eachMinor === 0n) throw new Error("Too little left to share");
  let spareMinor = restMinor - eachMinor * sharing;
  const meMinor = input.withMe ? eachMinor + spareMinor : 0n;
  if (input.withMe) spareMinor = 0n;
  const shares = resolved.map(({ name, personId, fixedMinor }) => {
    if (fixedMinor !== null) return { name, personId, amountMinor: fixedMinor };
    const amountMinor = eachMinor + spareMinor;
    spareMinor = 0n;
    return { name, personId, amountMinor };
  });
  const signed = (minor: bigint) => formatInputAmount(-minor, input.currency);
  const extraCategories = (input.extraCategories ?? []).map(({ amount, categoryId }) => {
    const minor = parseManualAmount(amount, input.currency);
    if (minor <= 0n) throw new Error("Enter an amount for each category");
    return { minor, categoryId };
  });
  const primaryMinor = meMinor - extraCategories.reduce((total, row) => total + row.minor, 0n);
  if (primaryMinor < 0n || (extraCategories.length > 0 && primaryMinor === 0n)) throw new Error("Leave part of your share for the first category");
  if (extraCategories.length + shares.length >= 20) throw new Error("Use up to 20 parts");
  const children: PeopleSplitChild[] = [
    ...(primaryMinor > 0n ? [{ amount: signed(primaryMinor), categoryId: input.meCategoryId, note: "" }] : []),
    ...extraCategories.map(({ minor, categoryId }) => ({ amount: signed(minor), categoryId, note: "" })),
    ...shares.map(share => ({ amount: signed(share.amountMinor), categoryId: null, note: "", ...(share.personId ? { personId: share.personId } : { personName: share.name }) })),
  ];
  return { children, meMinor, shares };
}
export function recentCompany(shares: SharedExpenseShare[], people: ExpensePerson[]): { people: ExpensePerson[]; groups: ExpensePerson[][] } {
  const byId = new Map(people.map(person => [person.id, person])), byPurchase = new Map<string, SharedExpenseShare[]>();
  for (const share of shares) byPurchase.set(share.transactionId, [...byPurchase.get(share.transactionId) ?? [], share]);
  const purchases = [...byPurchase.values()].sort((a, b) => (b[0]?.postedOn ?? "").localeCompare(a[0]?.postedOn ?? ""));
  const groups = new Map<string, ExpensePerson[]>(), recent = new Set<ExpensePerson>();
  for (const purchase of purchases) {
    const company = purchase.flatMap(share => byId.get(share.personId) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    for (const person of company) recent.add(person);
    if (company.length > 1) groups.set(company.map(person => person.id).join(), company);
  }
  return { people: [...recent, ...people.filter(person => !recent.has(person))], groups: [...groups.values()].slice(0, 3) };
}
export const paymentOf = (review: Pick<SharedPaybackReview, "amountMinor" | "currencyCode" | "postedOn">): Payback =>
  ({ amountMinor: BigInt(review.amountMinor), currencyCode: review.currencyCode, postedOn: review.postedOn });
export function defaultAllocations(review: SharedPaybackReview, shares: PersonLine[], book: RateBook): PaybackPart[] {
  const byId = new Map(shares.map(share => [share.id, share]));
  return paybackParts(review.suggestedShareIds.flatMap(id => byId.get(id) ?? []), paymentOf(review), absMinor(review.remainingMinor), book);
}
export function chosenAllocations(review: SharedPaybackReview, chosen: PersonLine[], typed: Record<string, string>, book: RateBook): { parts: PaybackPart[]; problem: string | null } {
  const payment = paymentOf(review), byHand = new Map<string, bigint>();
  for (const line of chosen) {
    const text = typed[line.id]?.trim();
    if (!text) continue;
    let minor: bigint;
    try { minor = parseManualAmount(text, review.currencyCode); } catch { return { parts: [], problem: `Check the amount for ${line.description}` }; }
    if (minor <= 0n || (line.currencyCode === review.currencyCode && minor > paybackValue(line, payment, book))) return { parts: [], problem: `Check the amount for ${line.description}` };
    byHand.set(line.id, minor);
  }
  const left = absMinor(review.remainingMinor) - [...byHand.values()].reduce((sum, minor) => sum + minor, 0n);
  if (left < 0n) return { parts: [], problem: "That is more than the payment" };
  const automatic = new Map(paybackParts(chosen.filter(line => !byHand.has(line.id)), payment, left, book).map(part => [part.share.id, part]));
  return { problem: null, parts: chosen.flatMap(share => {
    const minor = byHand.get(share.id);
    return minor === undefined ? automatic.get(share.id) ?? [] : [{ share, amountMinor: minor, shareMinor: settledBy(share, payment, minor, book) }];
  }) };
}
export function dedupePaybackReviews(reviews: SharedPaybackReview[]): SharedPaybackReview[] {
  const seen = new Set<string>();
  const result: SharedPaybackReview[] = [];
  for (const review of reviews) {
    if (seen.has(review.paymentId)) continue;
    seen.add(review.paymentId);
    result.push(review);
  }
  return result;
}
export type PersonSummary = { personId: string; personName: string; lines: PersonLine[]; open: { currencyCode: string; minor: bigint }[]; totalMinor: bigint; missingRates: string[] };
export function summarizePeople(lines: PersonLine[], book: RateBook, today: string): PersonSummary[] {
  const byPerson = new Map<string, PersonLine[]>();
  for (const line of lines) byPerson.set(line.personId, [...byPerson.get(line.personId) ?? [], line]);
  return [...byPerson].map(([personId, own]) => {
    const open = new Map<string, bigint>(), missing = new Set<string>();
    for (const line of own) open.set(line.currencyCode, (open.get(line.currencyCode) ?? 0n) + BigInt(line.openMinor));
    return { personId, personName: own[0]?.personName ?? "", lines: own, open: [...open].filter(([, minor]) => minor !== 0n).map(([currencyCode, minor]) => ({ currencyCode, minor })),
      totalMinor: book.total(open, today, missing), missingRates: [...missing] };
  }).sort((a, b) => Number(absMinor(b.totalMinor) - absMinor(a.totalMinor)) || a.personName.localeCompare(b.personName));
}
export function owedTotals(people: PersonSummary[]): { toYouMinor: bigint; byYouMinor: bigint } {
  return people.reduce((sum, { totalMinor }) => totalMinor > 0n ? { ...sum, toYouMinor: sum.toYouMinor + totalMinor } : { ...sum, byYouMinor: sum.byYouMinor - totalMinor }, { toYouMinor: 0n, byYouMinor: 0n });
}
