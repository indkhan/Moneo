import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { loadAgentRun } from "@/lib/ai/agent-state";
import { Page } from "@/components/ui/page";
import { MissionControl } from "@/components/mission-control";

export const metadata = { title: "Agent run" };

export default async function AgentRunPage({ params }: { params: Promise<{ id: string }> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const run = await loadAgentRun(context.supabase, context.workspace.id, id.data);
  if (!run) notFound();
  return <Page><MissionControl initial={run} locale={context.workspace.locale} timeZone={context.workspace.timezone} /></Page>;
}
