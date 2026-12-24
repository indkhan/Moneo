import { headers } from "next/headers";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { appUrl } from "@/lib/env";
import type { Access } from "@/lib/mcp/access";
import { resourceUrl, serverOrigin } from "@/lib/mcp/address";
import { ConnectAgent, ConnectionRow } from "./connection-parts";
import { Group, Row } from "./rows";

export async function ConnectionsSection() {
  const [{ supabase, workspace }, requestHeaders] = await Promise.all([requireWorkspace(), headers()]);
  const url = resourceUrl(serverOrigin(requestHeaders) ?? appUrl());
  const { data, error } = await supabase.from("mcp_connections").select("id, name, access, last_used_at").eq("workspace_id", workspace.id).is("revoked_at", null).order("created_at", { ascending: false });
  const { date } = displayFormat(workspace.locale, workspace.timezone);
  return <Group id="agents" title="Agents">
    <Row label="Connect your own agent" detail="Claude, Codex or anything that speaks MCP" control={<ConnectAgent url={url} />} />
    {error && <Row label={<span role="alert" className="text-danger">Your connections could not be loaded</span>} />}
    {data?.map(row => <ConnectionRow key={row.id} id={row.id} name={row.name} access={row.access as Access} used={row.last_used_at ? `Used ${date(row.last_used_at)}` : "Not used yet"} />)}
  </Group>;
}
