import { daysBetween } from "./calendar";

const words = (name: string) => new Set(name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);

export function shareAWord(first: string, second: string) {
  const shared = words(second);
  return [...words(first)].some(word => shared.has(word));
}

type Planned = { accountId: string; date: string; amountMinor: bigint };

export const samePlan = (first: Planned, second: Planned) => first.accountId === second.accountId && first.amountMinor === second.amountMinor && Math.abs(daysBetween(first.date, second.date)) <= 5;
