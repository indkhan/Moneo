import { InBase } from "@/components/ui/in-base";
import { displayFormat } from "@/lib/display-format";
import type { RateBook } from "@/lib/finance/fx";
import { type PersonSummary } from "../shared-expenses/share-view";
import { absMinor } from "@/lib/finance/minor";

export function OwedAmount({ summary, book, today, locale }: { summary: PersonSummary; book: RateBook; today: string; locale: string }) {
  const { money } = displayFormat(locale), { open, totalMinor } = summary, [only, another] = open;
  if (!only) return <span className="text-muted-foreground">Settled</span>;
  return <span className="shrink-0 text-right">{another ? money(absMinor(totalMinor), book.currency) : <InBase minor={absMinor(only.minor)} currency={only.currencyCode} book={book} date={today} locale={locale} />}
    <span className="block text-xs text-muted-foreground">{(another ? totalMinor : only.minor) > 0n ? "owes you" : "you owe"}</span></span>;
}
