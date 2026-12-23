"use client";

import { useState } from "react";
import { ghostButton, outlineButton } from "@/components/form-styles";

export function ConfirmButton({ label, confirm, note, disabled, onConfirm }: { label: string; confirm: string; note?: string; disabled?: boolean; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" disabled={disabled} onClick={() => setAsking(true)} className={`${ghostButton} -ml-3 text-danger`}>{label}</button>;
  return <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
    {note && <p className="basis-full text-sm text-muted-foreground">{note}</p>}
    <button type="button" autoFocus disabled={disabled} onClick={() => { setAsking(false); onConfirm(); }} className={`${outlineButton} border-danger/40 text-danger`}>{confirm}</button>
    <button type="button" onClick={() => setAsking(false)} className={ghostButton}>Cancel</button>
  </div>;
}
