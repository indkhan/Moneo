"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { outlineButton } from "@/components/form-styles";
import { useTimeout } from "@/lib/use-polling";

export function CopyText({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useTimeout(() => setState("idle"), state === "copied" ? 2000 : null);
  return <div><button type="button" className={outlineButton} onClick={async () => { try { await navigator.clipboard.writeText(text); setState("copied"); } catch { setState("failed"); } }}>
    {state === "copied" ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}{state === "copied" ? "Copied" : label}</button>
    {state === "failed" && <span role="alert" className="ml-3 text-sm text-danger">Select the text and copy it yourself.</span>}</div>;
}
