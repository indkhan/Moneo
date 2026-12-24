"use client";

import { ChevronRight, FileUp, Landmark, PencilLine, Plus, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ConnectBank } from "@/components/connected-banks";
import { outlineButton } from "@/components/form-styles";
import { ConnectScalable } from "@/components/scalable-connection";
import { Drawer } from "@/components/ui/drawer";
import { listRow, quietAction } from "@/components/ui/page";

type Choice = "bank" | "scalable" | "manual";
const icon = "grid size-9 shrink-0 place-items-center rounded-lg bg-muted";
const CHOICES = [["bank", "Connect a bank", Landmark], ["scalable", "Connect Scalable", TrendingUp], ["manual", "Enter by hand", PencilLine]] as const;

export function AddAccountPanel({ initial, children }: { initial?: Choice; children: ReactNode }) {
  return <Drawer trigger={<><Plus className="size-4" aria-hidden="true" />Add</>} triggerLabel="Add an account" triggerClassName={outlineButton} title="Add an account" hash="add-account" initiallyOpen={!!initial}><Choices initial={initial}>{children}</Choices></Drawer>;
}

function Choices({ initial, children }: { initial?: Choice; children: ReactNode }) {
  const [choice, setChoice] = useState(initial);
  if (choice) return <><button type="button" className={`${quietAction} -ml-2 mb-3`} onClick={() => setChoice(undefined)}>All ways</button>{choice === "bank" ? <ConnectBank /> : choice === "scalable" ? <ConnectScalable /> : children}</>;
  const row = `${listRow} w-[calc(100%+1.25rem)] text-left font-medium`, arrow = <ChevronRight className="size-4 text-subtle" aria-hidden="true" />;
  return <ul>{CHOICES.map(([id, label, Icon]) => <li key={id}><button type="button" className={row} onClick={() => setChoice(id)}><span className={icon}><Icon className="size-4.5" aria-hidden="true" /></span><span className="flex-1">{label}</span>{arrow}</button></li>)}
    <li><Link href="/import" className={row}><span className={icon}><FileUp className="size-4.5" aria-hidden="true" /></span><span className="flex-1">Import a file</span>{arrow}</Link></li></ul>;
}
