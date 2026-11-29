import type { requireWorkspace } from "@/lib/auth";
import type { QueryShared } from "@/lib/ai/artifact-data";
import { cardScope, loadCardVersion, renderCard } from "@/lib/cards/render";
import { declaredParts } from "@/lib/cards/parts";
import { Skeleton } from "@/components/skeleton";
import { WidgetFrame } from "@/components/widget-frame";
import { CardView } from "./card-view";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
export type HomeCardRow = { id: string; title: string; published_version: number | null };

export async function HomeCard({ card, context, shared, version, ask }: { card: HomeCardRow; context: Context; shared?: QueryShared; version?: number; ask?: string }) {
  const shown = version ?? card.published_version;
  const row = shown ? await loadCardVersion(context.supabase, context.workspace.id, card.id, shown) : null;
  const rendered = row ? await renderCard(row, context, { shared }) : { tree: null, error: "This card has no version yet.", params: [] };
  return <CardView key={row?.version} cardId={card.id} title={row?.title ?? card.title} tree={rendered.tree} error={rendered.error} params={rendered.params} local={rendered.local ?? null}
    scope={cardScope(card.id)} version={version} ask={ask} locale={context.workspace.locale} declared={row ? declaredParts(row.compiled) : []} />;
}

export function CardSkeleton({ title }: { title: string }) {
  return <WidgetFrame title={title} ai loading fitted>
    <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3"><Skeleton className="h-9 w-40" /><Skeleton className="min-h-0 flex-1" /></div>
  </WidgetFrame>;
}
