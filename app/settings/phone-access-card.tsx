"use client";

import { useActionState } from "react";
import { outlineButton } from "@/components/form-styles";
import { Group, Row } from "./rows";
import { turnOff, turnOn, type PhoneAccessState } from "./phone-access-actions";

const external = "underline underline-offset-2 hover:text-foreground";

function nextStep(state: PhoneAccessState) {
  if (state.state === "not_installed") return <>Install <a className={external} href="https://tailscale.com/download" target="_blank" rel="noreferrer">Tailscale</a> and sign in. It is free.</>;
  if (state.state === "disconnected") return "Open Tailscale and connect.";
  if (state.state === "signed_out") return state.link ? <a className={external} href={state.link} target="_blank" rel="noreferrer">Sign in to Tailscale</a> : "Open Tailscale and sign in.";
  if (state.state === "needs_approval" && state.link) return <a className={external} href={state.link} target="_blank" rel="noreferrer">Allow secure addresses in Tailscale</a>;
  if (state.state === "busy") return <span role="alert" className="text-warning">Another app uses this Tailscale address. Clear it with <code className="rounded bg-muted px-1">tailscale serve --https=443 off</code></span>;
  return "Private, over Tailscale";
}

export function PhoneAccessCard({ initial, desktop }: { initial: PhoneAccessState; desktop: boolean }) {
  const [state, change, pending] = useActionState<PhoneAccessState>(async previous => {
    try { return await (previous.state === "on" ? turnOff(previous) : turnOn(previous)); }
    catch { return { ...previous, error: "The connection was lost. If you turned this off from your phone, turn it on again from the computer." }; }
  }, initial);
  const on = state.state === "on";
  return <Group id="phone" title="Phone">
    <Row label="Phone and tablet" detail={on ? "On for every device on your Tailscale network" : nextStep(state)} control={<form action={change}><button disabled={pending} className={outlineButton} onClick={event => {
      if (on && !window.confirm("Turn off phone and tablet access?")) event.preventDefault();
    }}>{pending ? "Checking…" : on ? "Turn off" : state.state === "off" ? "Turn on" : "Check again"}</button></form>}>
      {state.state === "on" && <div className="my-4 flex flex-col gap-5 sm:flex-row sm:items-center">
        {/* eslint-disable-next-line @next/next/no-img-element -- generated on the server for this address */}
        <img alt={`Scan code for ${state.url}`} src={`data:image/svg+xml;utf8,${encodeURIComponent(state.qr)}`} className="size-36 shrink-0 rounded-lg border border-border bg-white p-2" />
        <ol className="list-decimal space-y-1.5 pl-5 text-sm marker:text-muted-foreground">
          <li>Sign in to <a className={external} href="https://tailscale.com/download" target="_blank" rel="noreferrer">Tailscale</a> on your phone</li>
          <li>Scan, or open <a className={`break-all ${external}`} href={state.url}>{state.url}</a></li>
          <li>Add to Home Screen</li>
          <li>Keep this computer awake{desktop ? "" : <> with <code className="rounded bg-muted px-1">npm start</code> running</>}</li>
        </ol>
      </div>}
      {state.error && <p role="alert" className="mt-1 text-sm text-danger">{state.error}</p>}
    </Row>
  </Group>;
}
