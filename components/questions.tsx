"use client";

import Link from "next/link";
import { useState } from "react";
import { outlineButton, primaryButton } from "@/components/form-styles";
import { evidenceLink } from "@/components/ui/decision";
import { quietAction, Section } from "@/components/ui/page";
import { useBusy } from "@/components/use-busy";
import { displayFormat } from "@/lib/display-format";
import { answer, takeBack } from "@/lib/question-actions";
import type { AnswerUndo, Question } from "@/lib/questions";

type Answered = { question: Question; label: string; undo?: AnswerUndo; applied: number };

function Row({ question, answered, locale, onAnswer, onUndone }: { question: Question; answered?: Answered; locale: string; onAnswer: (answered: Answered) => void; onUndone: () => void }) {
  const { date, money } = displayFormat(locale), [busy, start] = useBusy(), [error, setError] = useState<string>();
  const choose = (value: string, label: string) => start(async () => {
    setError(undefined);
    const result = await answer(question.key, value).catch(() => ({ error: "Could not save. Try again." }));
    if ("error" in result) setError(result.error); else onAnswer({ question, label, ...result });
  });
  const undo = (token: AnswerUndo) => start(async () => {
    setError(undefined);
    const result = await takeBack(token).catch(() => ({ error: "Could not undo. Try again." }));
    if (result.error) setError(result.error); else onUndone();
  });
  return <li className="flex min-h-14 flex-wrap items-start gap-x-4 gap-y-2 py-3 text-sm">
    <div className="min-w-48 flex-1">
      <p className="text-pretty font-medium leading-6">{question.title}</p>
      {!answered && question.payments.length > 0 ? <details><summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">{question.detail}</summary>
        <ul className="mt-1">{question.payments.map(row => <li key={row.id}><Link href={`/money/transactions?transaction=${row.id}`} className={evidenceLink}><span className="w-24 shrink-0">{date(row.date)}</span><span className="min-w-0 flex-1 truncate">{row.description}</span><span>{money(row.amountMinor, row.currency)}</span></Link></li>)}</ul></details>
        : question.detail && <p className="text-[13px] text-muted-foreground">{question.detail}</p>}
      {error && <p role="alert" className="mt-1 text-[13px] text-danger">{error}</p>}
    </div>
    {answered ? <p role="status" className="flex min-h-9 items-center gap-1 text-muted-foreground"><span className="text-foreground">{answered.label}</span>{answered.applied > 1 && <span>· {answered.applied} payments</span>}
      {answered.undo && <button type="button" disabled={busy} aria-label={`Undo: ${question.title}`} onClick={() => answered.undo && undo(answered.undo)} className={quietAction}>Undo</button>}</p>
      : <div role="group" aria-label={question.title} className="flex flex-wrap gap-1.5">{question.options.map(({ value, label }, index) =>
        <button key={value} type="button" disabled={busy} onClick={() => choose(value, label)} className={index === 0 ? primaryButton : outlineButton}>{label}</button>)}</div>}
  </li>;
}

export function Questions({ questions, locale, most = Infinity }: { questions: Question[]; locale: string; most?: number }) {
  const [answered, setAnswered] = useState<Answered[]>([]);
  const open = questions.filter(question => !answered.some(item => item.question.key === question.key)), shown = [...answered.map(item => item.question), ...open.slice(0, most)];
  if (!shown.length) return null;
  return <Section title={open.length ? open.length === 1 ? "1 question" : `${open.length} questions` : "Answered"}>
    <ul data-review className="divide-y divide-border">{shown.map(question => <Row key={question.key} question={question} locale={locale} answered={answered.find(item => item.question.key === question.key)}
      onAnswer={item => setAnswered(current => [...current, item])} onUndone={() => setAnswered(current => current.filter(item => item.question.key !== question.key))} />)}</ul>
    {open.length > most && <Link href="/inbox" className={`${quietAction} -ml-2`}>{open.length - most} more in Inbox</Link>}
  </Section>;
}
