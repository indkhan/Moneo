"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { iconButton } from "@/components/ui/page";
import { useBusy, SafeForm } from "@/components/app-shell";
import { dismissAttentionItem, undoAgentChange } from "./actions";
import { ghostButton } from "@/components/form-styles";

export function DismissAttention({ kind, id }: { kind: "import" | "analysis" | "chat"; id: string }) {
  const [pending, start] = useBusy();
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState<string>();
  if (dismissed) return <span role="status" className="text-xs text-muted-foreground">Dismissed</span>;
  return <div className="flex shrink-0 flex-col items-end gap-1">
    <button type="button" disabled={pending} onClick={() => start(async () => {
      setError(undefined);
      try {
        const result = await dismissAttentionItem(kind, id);
        if (result.error) setError(result.error);
        else setDismissed(true);
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not dismiss"); }
    })} aria-label="Dismiss" title="Dismiss" className={iconButton}><X className="size-4" aria-hidden="true" /></button>
    {error && <span role="alert" className="text-xs text-danger">{error}</span>}
  </div>;
}

export function UndoAgentChange({ id }: { id: string }) {
  return <SafeForm action={undoAgentChange} className="flex shrink-0 flex-col items-end gap-1">
    <input type="hidden" name="id" value={id} />
    <button className={ghostButton}>Undo</button>
  </SafeForm>;
}
