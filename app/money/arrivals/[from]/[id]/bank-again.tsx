"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { outlineButton, primaryButton } from "@/components/form-styles";
import { useBusy } from "@/components/app-shell";

export function BankAgain({ connection }: { connection: { id: string; bank: string; country: string; signedOut: boolean } }) {
  const router = useRouter(), [busy, start] = useBusy(), [error, setError] = useState<string>();
  const again = () => start(async () => {
    setError(undefined);
    const response = await fetch(connection.signedOut ? "/api/bank/connect" : `/api/bank/connections/${connection.id}/sync`, { method: "POST", headers: { "content-type": "application/json" },
      ...(connection.signedOut ? { body: JSON.stringify({ aspspName: connection.bank, country: connection.country }) } : {}) }).catch(() => null);
    const body = await response?.json().catch(() => ({}));
    if (!response?.ok) { setError(body?.error ?? "The bank could not be reached"); return; }
    if (body.url) window.location.assign(body.url); else router.refresh();
  });
  return <><button type="button" disabled={busy} onClick={again} className={`${connection.signedOut ? primaryButton : outlineButton} ml-auto`}>{connection.signedOut ? "Sign in again" : "Try now"}</button>
    {error && <span role="alert" className="text-[13px] font-normal text-danger">{error}</span>}</>;
}
