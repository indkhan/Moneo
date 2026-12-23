import { dayTime } from "./calendar";

export function goalContributionProjection(goal: { targetMinor: bigint; savedMinor: bigint | null; monthlyMinor: bigint; startsOn: string | null }, today: string) {
  if (goal.savedMinor === null) return { remainingMinor: null, completionDate: null, contributions: null };
  const remainingMinor = goal.targetMinor > goal.savedMinor ? goal.targetMinor - goal.savedMinor : 0n;
  if (remainingMinor === 0n) return { remainingMinor, completionDate: today, contributions: 0n };
  if (goal.monthlyMinor <= 0n || !goal.startsOn) return { remainingMinor, completionDate: null, contributions: null };
  const start = new Date(dayTime(goal.startsOn)), current = new Date(dayTime(today));
  if (![start, current].every(date => Number.isFinite(date.getTime()))) throw new Error("Invalid contribution date");
  const monthDate = (offset: number) => {
    const date = new Date(start); date.setUTCDate(1); date.setUTCMonth(start.getUTCMonth() + offset);
    date.setUTCDate(Math.min(start.getUTCDate(), new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()));
    return date.toISOString().slice(0, 10);
  };
  let first = Math.max(0, (current.getUTCFullYear() - start.getUTCFullYear()) * 12 + current.getUTCMonth() - start.getUTCMonth());
  if (monthDate(first) < today) first++;
  const contributions = (remainingMinor + goal.monthlyMinor - 1n) / goal.monthlyMinor;
  const completionDate = contributions <= 2400n ? monthDate(first + Number(contributions) - 1) : null;
  return { remainingMinor, completionDate, contributions };
}

export function goalProgress(goal: { target_minor: string; recorded_saved_minor: string | null }, reservedMinor: bigint | null) {
  const target = BigInt(goal.target_minor), saved = goal.recorded_saved_minor !== null ? BigInt(goal.recorded_saved_minor) : reservedMinor;
  return { savedMinor: saved, share: saved === null || saved <= 0n || target <= 0n ? 0 : saved >= target ? 100 : Number(saved * 100n / target) };
}
