import { Section, listRow } from "@/components/ui/page";
import type { Answered } from "@/lib/organize/surfaces";
import { undoAnswerSafely } from "./actions";
import { Action } from "./parts";

export function RecentlyAnswered({ answered }: { answered: Answered[] }) {
  if (!answered.length) return null;
  return <Section title="Recently answered">
    <ul>{answered.map(item => <li key={item.id} className={listRow}>
      <span className="min-w-0 flex-1 truncate font-medium">{item.identityName ?? item.question}</span>
      <span className="text-[13px] text-muted-foreground">{item.applied} labelled</span>
      <Action action={undoAnswerSafely} fields={[["batch", item.batchId]]} label="Undo" name={`Undo the answer for ${item.identityName ?? item.question}`} look="ghost" />
    </li>)}</ul>
  </Section>;
}
