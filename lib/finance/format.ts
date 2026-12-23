import { minorDigits } from "./fx";
import { absMinor } from "./minor";

export function parseManualAmount(value: string, currency: string): bigint {
  const digits = minorDigits(currency);
  const trimmed = value.trim();
  const [, sign, whole, fraction] = (trimmed.length <= 30 ? /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed) : null) ?? [];
  if (whole === undefined || (fraction?.length ?? 0) > digits) throw new Error(`Enter a decimal amount with up to ${digits} decimal places, without grouping separators`);
  const minor = (BigInt(whole) * 10n ** BigInt(digits) + BigInt((fraction ?? "").padEnd(digits, "0") || "0")) * (sign ? -1n : 1n);
  if (minor < -9223372036854775808n || minor > 9223372036854775807n) throw new Error("Amount exceeds supported integer range");
  return minor;
}

function exactMinor(value: bigint | string | number): bigint {
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw new Error("Unsafe minor amount");
  return BigInt(value);
}

function moneyFormats(locale: string) {
  return {
    locale,
    integer: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
    decimal: new Intl.NumberFormat(locale).formatToParts(1.1).find(part => part.type === "decimal")?.value ?? ".",
    fractions: new Map<number, Intl.NumberFormat>(),
  };
}

let lastMoneyFormats: ReturnType<typeof moneyFormats> | undefined;

type CurrencyAffix = { symbol: string; before: boolean; gap: string };
const affixes = new Map<string, CurrencyAffix>();

function currencyAffix(currencyCode: string, locale: string): CurrencyAffix {
  const key = `${locale}|${currencyCode}`;
  const known = affixes.get(key);
  if (known) return known;
  let affix: CurrencyAffix = { symbol: currencyCode, before: true, gap: " " };
  try {
    const parts = new Intl.NumberFormat(locale, { style: "currency", currency: currencyCode, currencyDisplay: "symbol" }).formatToParts(1);
    const at = parts.findIndex(part => part.type === "currency");
    const number = parts.findIndex(part => part.type === "integer");
    const between = parts.slice(Math.min(at, number) + 1, Math.max(at, number)).filter(part => part.type === "literal").map(part => part.value).join("");
    const symbol = parts[at]?.value;
    if (symbol) affix = { symbol, before: at < number, gap: between ? " " : /[A-Za-z]$/.test(symbol) ? " " : "" };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  affixes.set(key, affix);
  return affix;
}

function withCurrency(number: string, negative: boolean, currencyCode: string, locale: string): string {
  const { symbol, before, gap } = currencyAffix(currencyCode, locale);
  return `${negative ? "-" : ""}${before ? `${symbol}${gap}${number}` : `${number}${gap}${symbol}`}`;
}

export function formatMoney(amountMinor: bigint | string | number, currencyCode: string, locale?: string): string {
  const value = exactMinor(amountMinor);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const digits = minorDigits(currencyCode);
  const divisor = 10n ** BigInt(digits);
  const whole = abs / divisor;
  if (locale) {
    const formats = lastMoneyFormats?.locale === locale ? lastMoneyFormats : (lastMoneyFormats = moneyFormats(locale));
    const integer = formats.integer.format(whole);
    if (!digits) return withCurrency(integer, negative, currencyCode, locale);
    let fraction = formats.fractions.get(digits);
    if (!fraction) {
      fraction = new Intl.NumberFormat(locale, { useGrouping: false, minimumIntegerDigits: digits, maximumFractionDigits: 0 });
      formats.fractions.set(digits, fraction);
    }
    return withCurrency(`${integer}${formats.decimal}${fraction.format(abs % divisor)}`, negative, currencyCode, locale);
  }
  if (digits === 0) return withCurrency(`${whole}`, negative, currencyCode, "en");
  const fraction = (abs % divisor).toString().padStart(digits, "0");
  return withCurrency(`${whole}.${fraction}`, negative, currencyCode, "en");
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function describeMissingInputs(keys: string[], names: Map<string, string> = new Map()): string[] {
  const label = (ref: string) => names.get(ref) ?? (uuid.test(ref) ? "An account" : ref);
  const describe = (key: string): string => {
    const [, subject, replacement] = /^(.+) for (.+)$/.exec(key) ?? [];
    if (subject !== undefined && replacement !== undefined) return `${describe(subject).replace(/^(An account|A balance)/, replacement)}`;
    const [kind, ...rest] = key.split(":");
    const part = (index: number) => rest[index] ?? "";
    if (kind === "balance" || kind === "available-balance") return !part(1) || part(1) === "missing" ? `${label(part(0))} needs a current balance` : part(1) === "stale" ? `${label(part(0))} has an out-of-date balance` : `${label(part(0))} balance is ${rest.slice(1).join(":")}`;
    if (kind === "rate") return `An account needs a ${rest.join(":").replace("->", " to ")} exchange rate`;
    if (kind === "currency") return `Currency ${part(0)} is not supported`;
    if (kind === "fx") return rest.length > 1 && part(0) !== "scenario" ? `${label(part(1))} needs an exchange rate` : "An exchange rate is missing";
    if (kind === "valuation") return `${names.get(part(0)) ?? "A valuation"} is dated in the future`;
    if (kind === "debt") return `A debt ${rest.slice(1).join(":") || "needs repayment terms"}`;
    if (kind === "occurrence") return `${part(0)} on ${part(1)}: evidence changed, review the association`;
    return key;
  };
  return [...new Set(keys.map(describe))];
}

export function describeOutdated(items: { name: string; asOf: string }[], date: (value: string) => string = value => value): string {
  const dates = [...new Set(items.map(item => item.asOf))].sort().reverse();
  const groups = dates.map(asOf => `${items.filter(item => item.asOf === asOf).map(item => item.name).join(", ")} (${date(asOf)})`);
  return `${items.length} ${items.length === 1 ? "valuation is not from today and uses its" : "valuations are not from today and use their"} last known value: ${groups.join("; ")}`;
}

export function formatInputAmount(amountMinor: bigint | string | number, currencyCode: string): string {
  const value = exactMinor(amountMinor);
  const abs = absMinor(value);
  const digits = minorDigits(currencyCode);
  const divisor = 10n ** BigInt(digits);
  const whole = abs / divisor;
  if (digits === 0) {
    return `${value < 0n ? "-" : ""}${whole}`;
  }
  const fraction = (abs % divisor).toString().padStart(digits, "0");
  return `${value < 0n ? "-" : ""}${whole}.${fraction}`;
}

export function formatWholeMoney(amountMinor: bigint | string | number, currencyCode: string, locale?: string): string {
  const digits = minorDigits(currencyCode), text = formatMoney(amountMinor, currencyCode, locale);
  return digits === 0 ? text : text.replace(new RegExp(`[.,]\\d{${digits}}(?=\\D*$)`), "");
}

export function formatCompactMoney(amountMinor: bigint | string | number, currencyCode: string, locale?: string): string {
  const format = new Intl.NumberFormat(locale, { style: "currency", currency: currencyCode, currencyDisplay: "symbol", notation: "compact", maximumFractionDigits: 1 });
  return format.format(formatInputAmount(amountMinor, currencyCode) as `${number}`).replace(/\s/g, " ");
}

export function minorFromMajor(major: number, currencyCode: string): bigint {
  const text = major.toFixed(minorDigits(currencyCode));
  if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error("Amount is too large to show exactly");
  return BigInt(text.replace(".", ""));
}
