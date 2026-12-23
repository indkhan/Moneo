import type { ReadonlyDb } from "@/lib/database";
import { z } from "zod";

export async function loadFindings(supabase: ReadonlyDb, workspaceId: string, { includeDecided = false } = {}) {
  const { data, error } = await supabase.from("agent_proposals").select("id, kind, title, detail, status, created_at").eq("workspace_id", workspaceId).in("kind", ["finding", "budget"])
    .in("status", includeDecided ? ["proposed", "failed", "accepted", "rejected"] : ["proposed", "failed"]).order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error(error.message);
  return { findings: data ?? [] };
}

export const findingDecisionSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(100).describe("Proposal ids from findings_list"),
  decision: z.enum(["accept", "reject"]).describe("accept also covers 'mark as seen/watched/acknowledged'; reject dismisses"),
}).strict();

export async function openFindingIds(supabase: ReadonlyDb, workspaceId: string, ids: string[]) {
  const { data, error } = await supabase.from("agent_proposals").select("id").eq("workspace_id", workspaceId).in("id", ids)
    .in("kind", ["finding", "budget"]).in("status", ["proposed", "failed"]);
  if (error) throw new Error(error.message);
  return (data ?? []).map(row => row.id as string);
}

export const decisionBlock = (ids: string[], decision: "accept" | "reject") => "```moneo-decision\n" + JSON.stringify({ ids, decision }) + "\n```";
