"use client";

import { startTransition, useActionState, useState } from "react";
import { control, fieldLabel } from "@/components/form-styles";
import { LOG_RETENTIONS, LOG_RETENTION_LABELS, type LogRetention } from "@/lib/logs/options";
import { setLogRetentionSafely } from "./log-actions";

export function LogRetentionSetting({ value }: { value: LogRetention }) {
  const [chosen, setChosen] = useState(value);
  const [state, submit, pending] = useActionState(setLogRetentionSafely, {});
  return <form>
    <label className={fieldLabel}>Keep logs for
      <select name="log_retention" value={chosen} disabled={pending} className={control} onChange={event => {
        const next = event.target.value as LogRetention, form = new FormData();
        setChosen(next);
        form.set("log_retention", next);
        startTransition(() => submit(form));
      }}>{LOG_RETENTIONS.map(option => <option key={option} value={option}>{LOG_RETENTION_LABELS[option]}</option>)}</select></label>
    {state.error && <p role="alert" className="mt-2 text-sm text-danger">{state.error}</p>}
  </form>;
}
