"use client";

import { ghostButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { undoAgentChange } from "./agent-actions";

export function UndoAgentChange({ id }: { id: string }) {
  return <SafeForm action={undoAgentChange} className="flex shrink-0 flex-col items-end gap-1">
    <input type="hidden" name="id" value={id} />
    <button className={ghostButton}>Undo</button>
  </SafeForm>;
}
