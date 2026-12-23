"use client";

import { X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { SAVED_EVENT } from "@/components/safe-form";
import { iconButton } from "./inspector";

export function Drawer({ trigger, triggerLabel, triggerClassName, title, hash, initiallyOpen = false, wide = false, onSaved, onOpen, children }: {
  trigger: ReactNode; triggerLabel?: string; triggerClassName: string; title: string; hash?: string | string[]; initiallyOpen?: boolean; wide?: boolean; onSaved?: () => void; onOpen?: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(initiallyOpen), hashes = [hash ?? []].flat().join(" ");
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  useEffect(() => {
    if (!hashes) return;
    const follow = () => { if (location.hash && hashes.split(" ").includes(location.hash.slice(1))) setOpen(true); };
    follow();
    const moves = (window as { navigation?: EventTarget }).navigation;
    moves?.addEventListener("currententrychange", follow);
    window.addEventListener("hashchange", follow);
    return () => { moves?.removeEventListener("currententrychange", follow); window.removeEventListener("hashchange", follow); };
  }, [hashes]);
  const afterSave = useEffectEvent(() => { setOpen(false); onSaved?.(); });
  useEffect(() => {
    const element = dialog.current, saved = () => afterSave();
    element?.addEventListener(SAVED_EVENT, saved);
    return () => element?.removeEventListener(SAVED_EVENT, saved);
  }, []);
  const closed = () => {
    setOpen(false);
    const url = new URL(location.href);
    if (url.hash && hashes.split(" ").includes(url.hash.slice(1))) url.hash = "";
    url.searchParams.delete("add");
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  };
  return <>
    <button type="button" aria-haspopup="dialog" aria-label={triggerLabel} title={triggerLabel} onClick={() => { setOpen(true); onOpen?.(); }} className={triggerClassName}>{trigger}</button>
    <dialog ref={dialog} aria-label={title} onClose={closed} onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}
      className={`${wide ? "sm:max-w-xl" : "sm:max-w-md"} m-0 ml-auto h-dvh max-h-none w-full max-w-none overflow-y-auto bg-background p-0 text-foreground backdrop:bg-black/25 lg:mb-2 lg:mr-2 lg:mt-(--sheet-top) lg:h-[calc(100dvh-0.5rem-var(--sheet-top))] lg:rounded-2xl lg:border lg:border-border motion-safe:open:animate-[drawer-in_0.22s_cubic-bezier(0.16,1,0.3,1)]`}>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-background px-6 pb-3 pt-[max(1.25rem,var(--top-inset))]"><h2 className="text-lg font-semibold tracking-[-0.02em]">{title}</h2>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className={`${iconButton} -mr-2`}><X className="size-4.5" aria-hidden="true" /></button></div>
      <div className="px-6 pb-8 pt-1">{open && children}</div>
    </dialog>
  </>;
}
