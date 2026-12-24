"use client";

import { startTransition, useActionState, useState } from "react";
import { setScalableArtifactDataSafely } from "./actions";

export function ScalableLiveToggle({ live }: { live: boolean }) {
  const [checked, setChecked] = useState(live);
  const [state, submit, pending] = useActionState(setScalableArtifactDataSafely, {});
  return <form>
    <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-4" checked={checked} disabled={pending}
      onChange={event => { const next = event.target.checked; setChecked(next); const form = new FormData(); form.set("artifact_scalable_data", next ? "live" : "snapshot"); startTransition(() => submit(form)); }} />
      <span>Live prices on your pages and cards<span className="block text-[13px] text-muted-foreground">Slower, and needs Scalable to be reachable.</span></span></label>
    {state.error && <p role="alert" className="mt-2 text-sm text-danger">{state.error}</p>}
  </form>;
}
