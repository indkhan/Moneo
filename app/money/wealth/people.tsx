import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { listRow, quietAction, Section } from "@/components/ui/page";
import type { RateBook } from "@/lib/finance/fx";
import { OwedAmount } from "../people/owed-amount";
import { Avatar } from "../shared-expenses/people-ui";
import { personHref, type PersonSummary } from "../shared-expenses/share-view";

const SHOWN = 5;

export function People({ people, book, today, locale }: { people: PersonSummary[]; book: RateBook; today: string; locale: string }) {
  return <Section title="People" action={<Link href="/money/people" className={quietAction}>{people.length > SHOWN ? `All ${people.length}` : "People"}<ChevronRight className="size-3.5" aria-hidden="true" /></Link>}>
    <ul>{people.slice(0, SHOWN).map(person => <li key={person.personId}><Link href={personHref(person.personId)} className={listRow}><Avatar name={person.personName} size="sm" /><span className="min-w-0 flex-1 truncate font-medium">{person.personName}</span><OwedAmount summary={person} book={book} today={today} locale={locale} /></Link></li>)}</ul></Section>;
}
