"use client";

import { useState } from "react";
import { putBackApp, restoreApp } from "@/lib/customize/actions";
import { useCustomize } from "./provider";

const button = "h-8 rounded-md px-2.5 text-[13px] font-medium hover:bg-foreground/10 max-lg:h-10";

export function CustomizeNotice() {
  const { safe, problems, document: customization, adopt, say } = useCustomize(), [busy, setBusy] = useState(false);
  if (!safe && !problems.length) return null;
  const reset = async () => {
    setBusy(true);
    const result = await restoreApp(0).catch(() => ({ error: "That did not work; try again" }));
    if ("error" in result) { setBusy(false); say(result.error); } else if (safe) document.location.href = "/safe?off"; else { setBusy(false); adopt(result.state); }
  };
  const keep = async () => {
    setBusy(true);
    const result = await putBackApp(customization, "Dropped what could not be read").catch(() => ({ error: "That did not work; try again" }));
    setBusy(false);
    if ("error" in result) say(result.error); else adopt(result.state);
  };
  return <aside role="status" data-part="notice" className="flex flex-wrap items-center gap-x-1 gap-y-1 border-b border-border bg-muted py-1.5 pl-5 pr-3 text-[13px] sm:pl-8 lg:rounded-t-2xl lg:pl-10">
    <p className="mr-auto min-w-0">{safe ? "Safe view: the standard app" : problems[0]}</p>
    <button type="button" disabled={busy} onClick={() => void reset()} className={button}>Reset everything</button>
    {safe ? <a href="/safe?off" className={`${button} inline-flex items-center`}>Back to mine</a> : <button type="button" disabled={busy} onClick={() => void keep()} className={button}>Keep the rest</button>}
  </aside>;
}
