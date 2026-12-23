"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { getMissingRates } from "./actions";

const asked = new Set<string>();

export function MissingRates({ currencies, to, className = "" }: { currencies: string[]; to: string; className?: string }) {
  const key = [...currencies].sort().join(" "), [first = ""] = currencies;
  const [pending, start] = useTransition(), [checked, setChecked] = useState(() => asked.has(key));
  useEffect(() => {
    if (!key || asked.has(key)) return;
    asked.add(key);
    start(async () => { await getMissingRates(); setChecked(true); });
  }, [key]);
  if (!currencies.length) return null;
  const names = currencies.join(", ");
  return <p role="status" className={`text-[13px] ${className}`}>{pending || !checked ? <span className="text-muted-foreground">Getting {names} rates…</span>
    : <span className="text-warning">{names} not counted: no exchange rate. <Link href={`/plan/currency?from=${first}&to=${to}#add-rate`} className="underline underline-offset-2">Add one</Link></span>}</p>;
}
