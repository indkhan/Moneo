"use client";

import { startTransition, useActionState, useState } from "react";
import { Switch } from "@/app/settings/rows";
import { setDailyRatesSafely } from "./actions";

export function DailyToggle({ daily }: { daily: boolean }) {
  const [checked, setChecked] = useState(daily);
  const [state, submit, pending] = useActionState(setDailyRatesSafely, {});
  return <form>
    <label className="flex items-center justify-between gap-6 text-sm">
      <span>European Central Bank rates<span className="block text-[13px] text-muted-foreground">Updated daily</span></span>
      <Switch checked={checked} disabled={pending} onChange={next => { setChecked(next); const form = new FormData(); form.set("exchange_rates", next ? "daily" : "manual"); startTransition(() => submit(form)); }} /></label>
    {state.error && <p role="alert" className="mt-2 text-sm text-danger">{state.error}</p>}
  </form>;
}
