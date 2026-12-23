"use client";

import { startTransition, useActionState, useState } from "react";
import { setDailyRatesSafely } from "./actions";

export function DailyToggle({ daily }: { daily: boolean }) {
  const [checked, setChecked] = useState(daily);
  const [state, submit, pending] = useActionState(setDailyRatesSafely, {});
  return <form>
    <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4" checked={checked} disabled={pending}
      onChange={event => { const next = event.target.checked; setChecked(next); const form = new FormData(); form.set("exchange_rates", next ? "daily" : "manual"); startTransition(() => submit(form)); }} />
      <span>Daily rates from the European Central Bank<span className="block text-[13px] text-muted-foreground">Downloads its public list. Nothing about you is sent.</span></span></label>
    {state.error && <p role="alert" className="mt-2 text-sm text-danger">{state.error}</p>}
  </form>;
}
