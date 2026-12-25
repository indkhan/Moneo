"use client";

import { useState } from "react";
import { ArrowUpCircle } from "lucide-react";
import type { UpdateDialog } from "@/components/update-dialog";
import type { AppUpdate } from "@/lib/app-update";
import { usePolling } from "@/lib/use-polling";
import { useTimeout } from "@/lib/use-timeout";

const WHILE_UPDATING_MS = 1_000, OTHERWISE_MS = 60 * 60_000;
const dialogCannotLoadSoNoPillShows = () => undefined;

export function useAppUpdate(active: boolean) {
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const [Dialog, setDialog] = useState<typeof UpdateDialog>();
  const [ready, setReady] = useState(false);
  useTimeout(() => setReady(true), active && !ready ? 3_000 : null);
  const working = update?.kind === "desktop" && (update.state === "downloading" || update.state === "installing");
  usePolling(async signal => {
    const response = await fetch("/api/app-update", { signal });
    if (!response.ok) return;
    const next = ((await response.json()) as { update: AppUpdate | null }).update;
    setUpdate(next);
    if (next) void import("@/components/update-dialog").then(module => setDialog(() => module.UpdateDialog), dialogCannotLoadSoNoPillShows);
  }, working ? WHILE_UPDATING_MS : OTHERWISE_MS, active && ready, { immediate: true });
  return { update: Dialog ? update : null, setUpdate, UpdateDialog: Dialog };
}

export function UpdatePill({ update, onClick }: { update: AppUpdate | null; onClick: () => void }) {
  if (!update) return null;
  return <button type="button" onClick={onClick} aria-haspopup="dialog" title={`Moneo ${update.latest} is available`}
    className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-lime px-3 text-[13px] font-semibold text-[#0f1011] hover:opacity-90">
    <ArrowUpCircle className="size-4" strokeWidth={1.8} aria-hidden="true" />Update
  </button>;
}
