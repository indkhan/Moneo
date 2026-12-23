"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ASK_EVENT, type AskSeed } from "./ask-about";
import { PanelRight } from "lucide-react";
import { CUSTOMIZED_EVENT } from "@/lib/customize/event";
import { cn } from "@/lib/utils";

const AiPanelDialog = dynamic(() => import("./ai-panel-dialog").then(module => module.AiPanelDialog), {
  ssr: false,
  loading: () => <span role="status" className="text-xs text-muted-foreground">Opening assistant…</span>,
});

export function AiPanel() {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [seed, setSeed] = useState<(AskSeed & { nonce: number }) | null>(null);
  useEffect(() => {
    const listener = (event: Event) => { setSeed({ ...(event as CustomEvent<AskSeed>).detail, nonce: Date.now() }); setLoaded(true); setOpen(true); };
    const showTheChange = () => { if (matchMedia("(max-width: 1023px)").matches) setOpen(false); };
    window.addEventListener(ASK_EVENT, listener);
    window.addEventListener(CUSTOMIZED_EVENT, showTheChange);
    return () => { window.removeEventListener(ASK_EVENT, listener); window.removeEventListener(CUSTOMIZED_EVENT, showTheChange); };
  }, []);
  useEffect(() => {
    document.documentElement.toggleAttribute("data-ai-panel", open);
    return () => document.documentElement.removeAttribute("data-ai-panel");
  }, [open]);
  return <>
    <button type="button" onClick={() => { setLoaded(true); setOpen(!open); }} aria-expanded={open} aria-haspopup="dialog" aria-controls={loaded ? "moneo-ai-panel" : undefined} aria-label="Ask Moneo" title="Open or close the assistant"
      className={cn("grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground", open && "bg-foreground/10 text-foreground")}><PanelRight className="size-[17px]" strokeWidth={1.8} aria-hidden="true" /></button>
    {loaded && createPortal(<AiPanelDialog open={open} seed={seed} onClose={() => setOpen(false)} />, document.body)}
  </>;
}
