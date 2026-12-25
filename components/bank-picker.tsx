"use client";

import { ChevronRight, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { control, outlineButton } from "@/components/form-styles";
import { listRow } from "@/components/ui/page";

type Bank = { name: string; country: string; logo: string | null };
const COUNTRIES = ["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IS", "IT", "LT", "LU", "LV", "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI", "SK"];
const OPEN_FAILED = "The bank login could not be opened.";
export const countryName = (code: string, locale?: string) => { try { return new Intl.DisplayNames(locale, { type: "region" }).of(code) ?? code; } catch { return code; } };

async function startConnection(aspspName: string, country: string) {
  const response = await fetch("/api/bank/connect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aspspName, country }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.url) throw new Error(body.error ?? OPEN_FAILED);
  window.location.assign(body.url);
}

function BankLogo({ bank }: { bank: Bank }) {
  const [broken, setBroken] = useState(false);
  return <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-white text-[13px] font-semibold text-black" aria-hidden="true">
    {/* eslint-disable-next-line @next/next/no-img-element -- bank logos come from Enable Banking's own address and need no optimizer */}
    {bank.logo && !broken ? <img src={bank.logo} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-contain p-1" onError={() => setBroken(true)} /> : bank.name.charAt(0)}</span>;
}

export function BankPicker() {
  const [country, setCountry] = useState(() => {
    const region = typeof navigator === "undefined" ? undefined : navigator.language.split("-")[1]?.toUpperCase();
    return region && COUNTRIES.includes(region) ? region : "DE";
  });
  const [banks, setBanks] = useState<Bank[] | null>(null), [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null), [opening, setOpening] = useState<string | null>(null), [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    fetch(`/api/bank/aspsps?country=${country}`).then(async response => {
      const body = await response.json().catch(() => ({}));
      if (!live) return;
      if (!response.ok) { setError(body.error ?? "Banks could not be loaded."); return; }
      setBanks(body.banks);
    }, () => { if (live) setError("Banks could not be loaded. Check your connection."); });
    return () => { live = false; };
  }, [country, asked]);
  const wanted = search.trim().toLowerCase(), startsWith = (bank: Bank) => bank.name.toLowerCase().startsWith(wanted);
  const shown = (banks ?? []).filter(bank => bank.name.toLowerCase().includes(wanted)).sort((a, b) => Number(startsWith(b)) - Number(startsWith(a)));
  const open = (name: string) => {
    setOpening(name); setError(null);
    startConnection(name, country).catch(failure => { setOpening(null); setError(failure instanceof Error ? failure.message : OPEN_FAILED); });
  };
  return <div>
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
      <label className="relative"><span className="sr-only">Search banks</span><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" aria-hidden="true" />
        <input type="search" autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder="Your bank" className={`${control} w-full pl-9`} /></label>
      <select aria-label="Country" value={country} onChange={event => { setCountry(event.target.value); setBanks(null); setError(null); }} className={`${control} max-w-36`}>
        {COUNTRIES.map(code => [code, countryName(code)]).sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select>
    </div>
    {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
    {error && !banks && <button type="button" className={`${outlineButton} mt-3`} onClick={() => { setError(null); setAsked(asked + 1); }}>Try again</button>}
    {!banks && !error && <ul aria-label="Loading banks" className="mt-3">{[0, 1, 2, 3, 4].map(item => <li key={item} className="flex min-h-13 items-center gap-3"><span className="size-9 animate-pulse rounded-lg bg-muted" /><span className="h-3.5 w-36 animate-pulse rounded bg-muted" /></li>)}</ul>}
    {banks && <ul aria-label="Banks" className="mt-3">{shown.map(bank => <li key={bank.name}><button type="button" disabled={!!opening} onClick={() => open(bank.name)} className={`${listRow} w-[calc(100%+1.25rem)] text-left disabled:opacity-60`}>
      <BankLogo key={bank.logo} bank={bank} /><span className="min-w-0 flex-1 truncate font-medium">{bank.name}</span>{opening === bank.name ? <span role="status" className="text-xs text-muted-foreground">Opening…</span> : <ChevronRight className="size-4 text-subtle" aria-hidden="true" />}</button></li>)}
      {!shown.length && <li className="py-3 text-sm text-muted-foreground">{banks.length ? `No “${search.trim()}” in ${countryName(country)}.` : `No banks in ${countryName(country)} yet.`} You can import a file instead.</li>}</ul>}
  </div>;
}
