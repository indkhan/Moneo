"use client";

import { useCallback } from "react";
import { cn } from "@/lib/utils";

export function Modal({ open, onClose, label, className, children }: { open: boolean; onClose: () => void; label: string; className?: string; children: React.ReactNode }) {
  const syncDialog = useCallback((dialog: HTMLDialogElement | null) => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return <dialog ref={syncDialog} aria-label={label} onClose={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    className={cn("m-0 max-h-none max-w-none bg-transparent p-0 text-foreground backdrop:bg-black/40 open:flex", className)}>
    {open && children}
  </dialog>;
}
