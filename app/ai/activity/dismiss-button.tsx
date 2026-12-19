"use client";

import { useState } from "react";
import { useBusy } from "@/components/use-busy";
import { dismissAttentionItem } from "./actions";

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
    })} className="min-h-8 rounded-lg border border-border px-3 text-xs font-medium hover:bg-muted disabled:opacity-50">
      {pending ? "Dismissing…" : "Dismiss"}
    </button>
    {error && <span role="alert" className="text-xs text-danger">{error}</span>}
  </div>;
}
