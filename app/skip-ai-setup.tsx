"use client";

import { useActionState } from "react";
import { ghostButton } from "@/components/form-styles";
import { skipAiSetup } from "./first-steps-actions";

export function SkipAiSetup() {
  const [state, action, pending] = useActionState(skipAiSetup, {});
  return <form action={action} className="inline-flex flex-col gap-1">
    <button disabled={pending} className={ghostButton}>{pending ? "Skipping…" : "Skip"}</button>
    {state.error && <span role="alert" className="text-xs text-danger">{state.error}</span>}
  </form>;
}
