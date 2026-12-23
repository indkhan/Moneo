import Link from "next/link";
import { Empty, Page, PageHeader } from "@/components/ui/page";
import { control, outlineButton } from "@/components/form-styles";
import { z } from "zod";
import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/auth";
import { ArtifactPreview } from "./artifact-preview";
import { artifactExamples } from "@/lib/ai/artifact-examples";
import { ArtifactPrompt } from "./artifact-prompt";
import { DeleteArtifactButton } from "./delete-artifact-button";
import { displayFormat } from "@/lib/display-format";
import { AutoRefresh } from "@/components/auto-refresh";
import { containingText } from "@/lib/like-pattern";

export const metadata = { title: "Library" };

const runningSince = () => new Date(Date.now() - 6 * 60_000).toISOString();

export default async function ArtifactsPage({ searchParams }: { searchParams: Promise<{ prompt?: string; q?: string }> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { supabase, workspace } = context;
  const { prompt, q: rawQuery } = await searchParams;
  const q = z.string().trim().max(100).catch("").parse(rawQuery ?? "");
  const gallery = supabase.from("artifacts").select("id, title, updated_at, artifact_versions(prompt), conversations(chat_requests(id))")
    .eq("workspace_id", workspace.id).is("deleted_at", null).eq("artifact_versions.version", 1)
    .eq("conversations.chat_requests.workspace_id", workspace.id).eq("conversations.chat_requests.status", "running")
    .gt("conversations.chat_requests.created_at", runningSince()).limit(1, { referencedTable: "conversations.chat_requests" });
  const { data, error } = await (q ? gallery.ilike("title", containingText(q)) : gallery).order("updated_at", { ascending: false }).limit(200);
  const building = (artifact: NonNullable<typeof data>[number]) => artifact.conversations.some(chat => chat.chat_requests.length > 0);
  const { dayMonth } = displayFormat(workspace.locale, workspace.timezone);
  return <Page>
    <PageHeader path="/ai/artifacts" actions={(q || (data?.length ?? 0) > 6) && <form role="search" action="/ai/artifacts"><input type="search" name="q" aria-label="Search the library" defaultValue={q} maxLength={100} placeholder="Search" className={`${control} w-52`} /></form>} />
    <section aria-label="New artifact" className="max-w-[780px]"><ArtifactPrompt key={prompt} defaultValue={prompt?.slice(0, 4000)} placeholder="Build a page, report or tool from your money" examples={artifactExamples} /></section>
    <section aria-label="Your library" className="mt-10">
      {data?.some(building) && <AutoRefresh everyMs={3000} />}
      {error ? <Empty action={<Link href="/ai/artifacts" className={outlineButton}>Try again</Link>}><span role="alert">Your library could not be loaded.</span></Empty>
        : !data.length ? q && <Empty action={<Link href="/ai/artifacts" className={outlineButton}>Show all</Link>}>Nothing called “{q}”</Empty>
        : <ul className="grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">{data.map(artifact => <li key={artifact.id} className="group relative min-w-0">
          <div className="overflow-hidden rounded-xl border border-border transition-colors group-hover:border-foreground/25"><ArtifactPreview id={artifact.id} title={artifact.title} hasPage={!!artifact.artifact_versions.length} building={building(artifact)} /></div>
          <div className="mt-2.5 flex min-h-8 items-center gap-2 text-sm">
            <Link href={`/ai/artifacts/${artifact.id}`} title={artifact.title} className="min-w-0 truncate font-medium after:absolute after:inset-0 after:rounded-xl">{artifact.title}</Link>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground lg:pointer-fine:group-hover:hidden lg:pointer-fine:group-focus-within:hidden">{dayMonth(artifact.updated_at)}</span>
            <DeleteArtifactButton id={artifact.id} title={artifact.title} label="" className="relative z-10 lg:pointer-fine:hidden lg:pointer-fine:group-hover:block lg:pointer-fine:group-focus-within:block" />
          </div></li>)}</ul>}
    </section>
  </Page>;
}
