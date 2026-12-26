import { daysBetween } from "./calendar";

export const recurringCadences = ["weekly", "biweekly", "monthly", "quarterly", "yearly"] as const;
export const cadenceWords: Record<string, string> = { weekly: "Every week", biweekly: "Every two weeks", monthly: "Every month", quarterly: "Every quarter", yearly: "Every year" };
export const scheduleCadences = ["once", "daily", ...recurringCadences] as const;
export const cadenceLabels: Record<(typeof scheduleCadences)[number], string> = {
  once: "Once", daily: "Daily", weekly: "Weekly", biweekly: "Every two weeks", monthly: "Monthly", quarterly: "Quarterly", yearly: "Yearly",
};

const words = (name: string) => new Set(name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
export function shareAWord(first: string, second: string) {
  const shared = words(second);
  return [...words(first)].some(word => shared.has(word));
}
type Planned = { accountId: string; date: string; amountMinor: bigint };
export const samePlan = (first: Planned, second: Planned) => first.accountId === second.accountId && first.amountMinor === second.amountMinor && Math.abs(daysBetween(first.date, second.date)) <= 5;
