import { formatMoney } from "@/lib/finance/format";
import type { RateBook } from "@/lib/finance/fx";

export function InBase({ minor, currency, book, date, locale }: { minor: bigint; currency: string; book: RateBook; date: string; locale: string }) {
  const converted = currency === book.currency ? null : book.convert(minor, currency, date);
  return <span className="shrink-0 text-right tabular-nums">{formatMoney(minor, currency, locale)}{converted !== null && <span className="block text-xs text-muted-foreground">≈ {formatMoney(converted, book.currency, locale)}</span>}</span>;
}
