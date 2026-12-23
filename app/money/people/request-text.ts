import { displayFormat } from "@/lib/display-format";
import type { PersonLine } from "@/lib/finance/shared-expense-types";

export function requestText({ name, open, lines, payee }: { name: string; open: { currencyCode: string; minor: bigint }[]; lines: PersonLine[]; payee: { name: string; iban: string } | null }, locale: string): string {
  const { money, dayMonth } = displayFormat(locale), asked = new Set(open.map(item => item.currencyCode)), parts = lines.filter(line => asked.has(line.currencyCode)).reverse();
  const total = open.map(item => money(item.minor, item.currencyCode)).join(" and "), [only, another] = parts;
  const what = only && !another ? ` for ${only.description} on ${dayMonth(only.postedOn)}.` : `:\n${parts.map(line => `${line.description}, ${dayMonth(line.postedOn)}: ${money(line.openMinor, line.currencyCode)}`).join("\n")}`;
  return `Hi ${name}, you owe me ${total}${what}${payee ? `\n${payee.name}, ${payee.iban}` : ""}`;
}
