"use client";

import { useState } from "react";
import { quietLink } from "@/components/form-styles";
import { segment, segmentedGroup } from "@/components/segmented";
import { useBusy } from "@/components/use-busy";
import { MEANING_LABELS, type Meaning, type MeaningAnswer } from "@/lib/organize/meaning-labels";
import { answer, takeBack } from "@/lib/question-actions";
import type { AnswerUndo } from "@/lib/questions";

const INCOMING = ["earned", "back", "neither"] as const satisfies Meaning[];

export function MeaningChoice({ id, meaning, incoming, shared, payee, before }: { id: string; meaning: string | null; incoming: boolean; shared: boolean; payee: { id: string; name: string } | null; before?: AnswerUndo }) {
  const [always, setAlways] = useState(meaning === "unsure"), [undo, setUndo] = useState(before), [busy, start] = useBusy(), [error, setError] = useState<string>();
  const run = (work: () => Promise<{ error?: string; undo?: AnswerUndo }>, failed: string) => start(async () => {
    setError(undefined);
    const result = await work().catch((): { error: string; undo?: AnswerUndo } => ({ error: failed }));
    if (result.error) setError(result.error); else setUndo(result.undo);
  });
  const choose = (value: MeaningAnswer) => run(() => answer(always && payee ? `meaning:${payee.id}` : `meaning:payment:${id}`, value), "Could not save. Try again.");
  const back = undo && <button type="button" disabled={busy} className={quietLink} onClick={() => run(async () => ({ undo: undefined, ...await takeBack(undo) }), "Could not undo. Try again.")}>Undo</button>;
  return <section aria-label="Counts as" className="space-y-2.5 text-sm">
    {incoming ? <>
      <div role="group" aria-label="Counts as" className={`${segmentedGroup} w-full`}>{INCOMING.map(value => <button key={value} type="button" disabled={busy} aria-pressed={meaning === value} onClick={() => choose(value)} className={`${segment(meaning === value)} h-8 flex-1 justify-center text-[13px]`}>{MEANING_LABELS[value]}</button>)}</div>
      {(payee || back) && <div className="flex min-h-6 items-center justify-between gap-3">{payee ? <label className="flex min-w-0 items-center gap-2 text-muted-foreground"><input type="checkbox" checked={always} onChange={event => setAlways(event.target.checked)} className="size-4 accent-foreground" /><span className="truncate">Always for {payee.name}</span></label> : <span />}{back}</div>}
    </> : meaning === "neither" ? <p className="flex items-center gap-3 text-muted-foreground">Left out of spending<button type="button" disabled={busy} onClick={() => choose("spent")} className={quietLink}>Count it</button></p>
      : !shared && <button type="button" disabled={busy} onClick={() => choose("neither")} className={quietLink}>Leave out of spending</button>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}
