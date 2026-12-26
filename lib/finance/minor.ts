import { parseManualAmount } from "./format";

export function absMinor(value: string | bigint): bigint {
  const minor = BigInt(value), negative = minor < 0n;
  return negative ? -minor : minor;
}

const magnitude = (value: string, currency: string) => { const minor = parseManualAmount(value, currency); return absMinor(minor); };
export function amountBounds(direction: string, from: string, to: string, currency: string) {
  if (direction !== "outflow" && direction !== "income") return { minAmount: from ? parseManualAmount(from, currency) : undefined, maxAmount: to ? parseManualAmount(to, currency) : undefined };
  const low = from ? magnitude(from, currency) : undefined, high = to ? magnitude(to, currency) : undefined;
  return direction === "income" ? { minAmount: low, maxAmount: high } : { minAmount: high === undefined ? undefined : -high, maxAmount: low === undefined ? undefined : -low };
}
export function shownBounds(direction: string | undefined, minAmount?: string, maxAmount?: string) {
  if (direction !== "outflow") return { from: minAmount, to: maxAmount };
  const positive = (minor?: string) => minor === undefined ? undefined : minor.replace(/^-/, "");
  return { from: positive(maxAmount), to: positive(minAmount) };
}
