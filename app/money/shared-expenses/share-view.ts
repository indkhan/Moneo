import type { ExpensePerson, SharedExpenseShare, SharedPaybackReview } from "@/lib/finance/shared-expense-types";
import { parseManualAmount } from "@/lib/finance/transaction-input";
import { formatInputAmount, formatMoney } from "@/lib/finance/format";

export const absMinor = (value: string | bigint): bigint => {
  const minor = typeof value === "bigint" ? value : BigInt(value);
  return minor < 0n ? -minor : minor;
};

export type ShareState = { kind: "open" | "partial" | "paid" | "youOwe"; originalMinor: bigint; openMinor: bigint; paidBackMinor: bigint };

export function shareState(share: SharedExpenseShare): ShareState {
  const originalMinor = absMinor(share.originalMinor);
  const openMinor = BigInt(share.openMinor);
  if (openMinor < 0n) return { kind: "youOwe", originalMinor, openMinor, paidBackMinor: originalMinor - openMinor };
  if (openMinor === 0n) return { kind: "paid", originalMinor, openMinor, paidBackMinor: originalMinor };
  const paidBackMinor = originalMinor > openMinor ? originalMinor - openMinor : 0n;
  return { kind: paidBackMinor > 0n ? "partial" : "open", originalMinor, openMinor, paidBackMinor };
}

export function shareStatusText(share: SharedExpenseShare, locale?: string): string {
  const state = shareState(share);
  const money = (minor: bigint) => formatMoney(minor, share.currencyCode, locale);
  if (state.kind === "youOwe") return `You owe ${share.personName} ${money(-state.openMinor)} back`;
  if (state.kind === "paid") return "Paid back";
  if (state.kind === "partial") return `Partly paid back: ${money(state.paidBackMinor)} back, ${money(state.openMinor)} still owed`;
  return `${money(state.openMinor)} still owed`;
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
  meCategoryId: string | null;
  extraCategories?: { amount: string; categoryId: string | null }[];
  mode: "even" | "exact";
  participants: PeopleParticipant[];
  people: ExpensePerson[];
}): { children: PeopleSplitChild[]; meMinor: bigint; shares: PeopleSplitShare[] } {
  if (input.participants.length < 1 || input.participants.length > 19) throw new Error("Add at least one person to split with");
  const seen = new Set<string>();
  const resolved = input.participants.map(participant => {
    const saved = participant.personId ? input.people.find(person => person.id === participant.personId) : undefined;
    const name = (saved?.name ?? participant.name).trim();
    if (!participant.personId && !name) throw new Error("Name each person, or pick a saved contact");
    if (participant.personId && !saved && !name) throw new Error("Pick a saved contact, or enter a new name");
    const key = participant.personId ?? name.toLowerCase();
    if (seen.has(key)) throw new Error("Name each person once");
    seen.add(key);
    return { name: saved?.name ?? name, personId: participant.personId, amount: participant.amount ?? "" };
  });
  let meMinor: bigint;
  let shares: PeopleSplitShare[];
  if (input.mode === "even") {
    const even = evenShareAmounts(input.totalAbsMinor, resolved.length);
    if (even.perPersonMinor === 0n) throw new Error("This amount is too small to split evenly between that many people — use exact amounts");
    meMinor = even.meMinor;
    shares = resolved.map(person => ({ name: person.name, personId: person.personId, amountMinor: even.perPersonMinor }));
  } else {
    let total = 0n;
    shares = resolved.map(person => {
      let amountMinor: bigint;
      try { amountMinor = parseManualAmount(person.amount.trim().replace(/^-/, ""), input.currency); }
      catch { throw new Error(`Enter an amount for ${person.name}`); }
      if (amountMinor <= 0n) throw new Error(`Enter an amount above zero for ${person.name}`);
      total += amountMinor;
      return { name: person.name, personId: person.personId, amountMinor };
    });
    meMinor = input.totalAbsMinor - total;
    if (meMinor < 0n) throw new Error("Those shares add up to more than the total — reduce one of them");
  }
  if (meMinor === 0n) throw new Error("Your share would be zero — reduce a share so some of the purchase stays yours");
  const signed = (minor: bigint) => formatInputAmount(-minor, input.currency);
  const extraCategories = (input.extraCategories ?? []).map(({ amount, categoryId }) => {
    const minor = parseManualAmount(amount, input.currency);
    if (minor <= 0n) throw new Error("Enter a positive amount for each additional category");
    return { minor, categoryId };
  });
  const primaryMinor = meMinor - extraCategories.reduce((total, row) => total + row.minor, 0n);
  if (primaryMinor <= 0n) throw new Error("Leave part of your share for the first category");
  if (extraCategories.length + shares.length >= 20) throw new Error("Use up to 20 allocations for this split");
  const children: PeopleSplitChild[] = [
    { amount: signed(primaryMinor), categoryId: input.meCategoryId, note: "" },
    ...extraCategories.map(({ minor, categoryId }) => ({ amount: signed(minor), categoryId, note: "" })),
    ...shares.map(share => ({
      amount: signed(share.amountMinor), categoryId: null, note: "",
      ...(share.personId ? { personId: share.personId } : { personName: share.name }),
    })),
  ];
  return { children, meMinor, shares };
}

export function defaultAllocations(review: SharedPaybackReview, shares: SharedExpenseShare[]): { share: SharedExpenseShare; amountMinor: bigint }[] {
  let left = absMinor(review.remainingMinor);
  const byId = new Map(shares.map(share => [share.id, share]));
  const result: { share: SharedExpenseShare; amountMinor: bigint }[] = [];
  for (const shareId of review.suggestedShareIds) {
    const share = byId.get(shareId);
    if (!share || left <= 0n) continue;
    const openMinor = BigInt(share.openMinor);
    if (openMinor <= 0n || share.currencyCode !== review.currencyCode) continue;
    const amountMinor = openMinor < left ? openMinor : left;
    left -= amountMinor;
    result.push({ share, amountMinor });
  }
  return result;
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

export type PersonShareGroup = { personId: string; personName: string; currencyCode: string; shares: SharedExpenseShare[]; openMinor: bigint };

export function groupSharesByPerson(shares: SharedExpenseShare[]): PersonShareGroup[] {
  const groups = new Map<string, PersonShareGroup>();
  for (const share of shares) {
    const key = `${share.personId}|${share.currencyCode}`;
    const group = groups.get(key) ?? { personId: share.personId, personName: share.personName, currencyCode: share.currencyCode, shares: [] as SharedExpenseShare[], openMinor: 0n };
    group.shares.push(share);
    group.openMinor += BigInt(share.openMinor);
    groups.set(key, group);
  }
  return [...groups.values()];
}
