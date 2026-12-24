"use client";

import { Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { chip, outlineButton } from "@/components/form-styles";
import { Drawer } from "@/components/ui/drawer";

export function AddWealth({ forms }: { forms: { key: string; label: string; form: ReactNode }[] }) {
  return <Drawer trigger={<><Plus className="size-4" aria-hidden="true" />Add</>} triggerClassName={outlineButton} title="Add" hash="add"><Choice forms={forms} /></Drawer>;
}

function Choice({ forms }: { forms: { key: string; label: string; form: ReactNode }[] }) {
  const [kind, setKind] = useState(forms[0]?.key);
  return <><div role="group" aria-label="What to add" className="flex flex-wrap gap-1.5">{forms.map(item => <button key={item.key} type="button" aria-pressed={item.key === kind} onClick={() => setKind(item.key)} className={chip(item.key === kind)}>{item.label}</button>)}</div>
    {forms.find(item => item.key === kind)?.form}</>;
}
