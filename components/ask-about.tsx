"use client";

import { MessageCircleQuestion } from "lucide-react";
import type { ReactNode } from "react";

export type AskSeed = { question: string; about?: { kind: string; id?: string; label: string }; send?: boolean };
export const ASK_EVENT = "moneo-ask";

export function AskAbout({ question, about, label = "Ask about this", className, icon }: Required<Pick<AskSeed, "question" | "about">> & { label?: string; className?: string; icon?: ReactNode }) {
  return <button type="button" title={icon ? label : undefined} aria-label={`${label}: ${about.label}`} onClick={() => window.dispatchEvent(new CustomEvent<AskSeed>(ASK_EVENT, { detail: { question, about } }))}
    className={className ?? "inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"}>
    {icon ?? <><MessageCircleQuestion className="size-3.5" aria-hidden="true" />{label}</>}
  </button>;
}
