import { formatInputAmount } from "./format";

const MOST_TEXT = 140, MOST_MINOR = 99_999_999_999n;
const oneLine = (text: string, most: number) => text.replace(/\s+/g, " ").trim().slice(0, most);

export function paymentCode({ name, iban, amountMinor, text }: { name: string; iban: string; amountMinor: bigint; text: string }): string | null {
  if (amountMinor <= 0n || amountMinor > MOST_MINOR || !name.trim()) return null;
  return ["BCD", "002", "1", "SCT", "", oneLine(name, 70), iban, `EUR${formatInputAmount(amountMinor, "EUR")}`, "", "", oneLine(text, MOST_TEXT)].join("\n");
}
