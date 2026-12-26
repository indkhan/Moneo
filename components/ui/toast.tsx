"use client";

import { useTimeout } from "@/lib/use-polling";

export type ToastMessage = { key: number; text: string; error?: boolean; undo?: () => void };

export function Toast({ message, onDone }: { message: ToastMessage | null; onDone: () => void }) {
  useTimeout(onDone, message ? 7000 : null, message?.key);
  if (!message) return null;
  return <div role={message.error ? "alert" : "status"} className="fixed bottom-shelf mb-6 left-1/2 z-50 flex min-h-11 max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-full bg-foreground py-1.5 pl-5 pr-2 text-[13.5px] text-background shadow-xl max-lg:bottom-[calc(5rem+env(safe-area-inset-bottom))] [html[data-customizing]_&]:bottom-33 max-lg:[html[data-customizing]_&]:bottom-[calc(12rem+env(safe-area-inset-bottom))] motion-safe:animate-[toast-in_0.2s_ease-out]">
    <span className="min-w-0 truncate py-1 pr-3">{message.text}</span>
    {message.undo && <button type="button" onClick={message.undo} className="rounded-full bg-background/15 px-3 py-1.5 font-medium hover:bg-background/25">Undo</button>}
  </div>;
}
