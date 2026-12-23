"use client";

import { useActionState, useState } from "react";
import { control, fieldLabel, outlineButton } from "@/components/form-styles";
import { Drawer } from "@/components/ui/drawer";
import { resetAllData } from "./actions";
import { Row } from "./rows";

export function ResetData() {
  const [state, action, pending] = useActionState(resetAllData, {});
  const [typed, setTyped] = useState("");
  return <Row label="Start over" control={<Drawer trigger="Reset…" triggerLabel="Reset all data" triggerClassName={`${outlineButton} text-danger`} title="Reset all data">
    <p className="text-sm text-muted-foreground">Deletes every account, transaction, plan, chat and setting. This cannot be undone.</p>
    <form action={action} className="mt-5 grid gap-4">
      <label className={fieldLabel}>Type RESET to confirm<input name="confirmation" value={typed} onChange={event => setTyped(event.target.value)} autoComplete="off" spellCheck={false} className={control} /></label>
      <button disabled={typed !== "RESET" || pending} className="min-h-10 justify-self-start rounded-lg bg-danger px-4 text-sm font-medium text-background disabled:opacity-40">{pending ? "Resetting…" : "Reset all data"}</button>
      {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
    </form>
  </Drawer>} />;
}
