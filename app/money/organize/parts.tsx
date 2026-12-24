import Link from "next/link";
import type { ReactNode } from "react";
import { chip, control, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { iconButton } from "@/components/ui/inspector";
import type { SafeState } from "@/lib/safe-action";

export function Chips({ label, items }: { label: string; items: { href: string; text: string; active: boolean }[] }) {
  return <nav aria-label={label} className="flex flex-wrap gap-1.5">
    {items.map(item => <Link key={item.href} href={item.href} aria-current={item.active ? "page" : undefined} className={chip(item.active)}>{item.text}</Link>)}
  </nav>;
}

type Option = { id: string; name: string };
export function Pick({ name, label, options, empty, value }: { name: string; label: string; options: Option[]; empty: string; value?: string | null }) {
  return <select name={name} aria-label={label} defaultValue={value ?? ""} className={`${control} w-full`}>
    <option value="">{empty}</option>
    {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
  </select>;
}

const STYLES = { icon: iconButton, quiet: outlineButton, ghost: ghostButton, primary: primaryButton };

export function Action({ action, fields, label, name, look = "quiet" }: { action: (state: SafeState, form: FormData) => Promise<SafeState>; fields: [string, string][]; label: ReactNode; name: string; look?: keyof typeof STYLES }) {
  return <SafeForm action={action} className="inline-flex flex-wrap items-center gap-2">
    {fields.map(([key, value], index) => <input key={`${key}${index}`} type="hidden" name={key} value={value} />)}
    <button aria-label={name} title={look === "icon" ? name : undefined} className={STYLES[look]}>{label}</button>
  </SafeForm>;
}
