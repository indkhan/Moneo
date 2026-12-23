import { headers } from "next/headers";
import { requireWorkspace } from "@/lib/auth";
import { appUrl } from "@/lib/env";
import type { Access } from "@/lib/mcp/access";
import { resourceUrl, serverOrigin } from "@/lib/mcp/address";
import { ConnectionRow, Copyable, NewToken, SetupSnippets } from "./connection-parts";

export async function ConnectionsSection() {
  const [{ supabase, workspace }, requestHeaders] = await Promise.all([requireWorkspace(), headers()]);
  const url = resourceUrl(serverOrigin(requestHeaders) ?? appUrl());
  const { data, error } = await supabase.from("mcp_connections").select("id, name, access, last_used_at").eq("workspace_id", workspace.id).is("revoked_at", null).order("created_at", { ascending: false });
  const day = (at: string) => new Date(at).toLocaleDateString(workspace.locale, { timeZone: workspace.timezone, dateStyle: "medium" });
  return <section aria-labelledby="connections-title" className="min-w-0 rounded-xl border border-border bg-card p-6">
    <div className="flex items-center justify-between gap-3"><h2 id="connections-title" className="text-sm font-medium">Connections</h2><NewToken url={url} /></div>
    <p className="mt-1 text-sm text-muted-foreground">Let your own agents use Moneo over MCP.</p>
    <div className="mt-4 grid gap-3"><Copyable label="Server address" value={url} /><SetupSnippets url={url} /></div>
    {error && <p role="alert" className="mt-4 text-sm text-danger">Could not load your connections. Refresh to try again.</p>}
    {!!data?.length && <ul className="mt-5 divide-y divide-border border-t border-border">{data.map(row =>
      <ConnectionRow key={row.id} id={row.id} name={row.name} access={row.access as Access} used={row.last_used_at ? `Used ${day(row.last_used_at)}` : "Not used yet"} />)}</ul>}
  </section>;
}
