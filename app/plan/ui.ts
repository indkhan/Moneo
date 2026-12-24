import { z } from "zod";
import { parseManualAmount } from "@/lib/finance/transaction-input";
import { formatMoney } from "@/lib/finance/format";

export function percentOf(part: bigint, whole: bigint) {
  if (whole <= 0n || part <= 0n) return 0;
  return part >= whole ? 100 : Number(part * 100n / whole);
}

export function percentToBps(raw: unknown) {
  const [whole, fraction = ""] = z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a percent from 0 to 100 with up to 2 decimals").parse(raw).split(".");
  return z.number().int().min(0).max(10000, "Uncertainty cannot exceed 100%").parse(Number(whole) * 100 + Number(fraction.padEnd(2, "0")));
}

export const bpsToPercent = (bps: number) => String(bps / 100);

export function positiveMinor(raw: string, currency: string) {
  try {
    const minor = parseManualAmount(raw, currency);
    return minor > 0n ? minor.toString() : null;
  } catch { return null; }
}

type PlanningRecord = Record<string, unknown> | null;

export function planningTitle(record: PlanningRecord, categories?: Map<string, string>) {
  if (typeof record?.name === "string") return record.name;
  const category = categories?.get(String(record?.category_id)) ?? "Spending limit";
  return typeof record?.currency_code === "string" ? `${category} (${record.currency_code})` : category;
}

export function planningChange(before: PlanningRecord, after: PlanningRecord, locale?: string) {
  const record = after ?? before;
  const currency = record?.currency_code, key = record && "limit_minor" in record ? "limit_minor" : "amount_minor";
  const money = (value: unknown) => typeof value === "string" && typeof currency === "string" ? formatMoney(value, currency, locale) : null;
  if (!before || !after) return money(record?.[key]) ?? "";
  const parts = [];
  if (before[key] !== after[key]) parts.push(`${money(before[key])} → ${money(after[key])}`);
  if (before.enabled !== after.enabled) parts.push(after.enabled ? "Enabled" : "Disabled");
  if (before.rollover !== after.rollover) parts.push(after.rollover ? "Rollover on" : "Rollover off");
  else if (before.rollover_from !== after.rollover_from) parts.push(`Rollover from ${String(after.rollover_from).slice(0, 7)}`);
  return parts.join(", ") || (money(record?.[key]) ?? "");
}
