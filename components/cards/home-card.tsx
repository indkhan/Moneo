import type { requireWorkspace } from "@/lib/auth";
import type { QueryShared } from "@/lib/ai/artifact-data";
import { cardScope, loadCardVersion, renderCard } from "@/lib/cards/render";
import { CARD_BODY_HEIGHT, cardSize } from "@/lib/cards/sizes";
import { Skeleton } from "@/components/skeleton";
import { WidgetFrame } from "@/components/widget-frame";
import { CardView } from "./card-view";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
export type HomeCardRow = { id: string; title: string; size: string; published_version: number | null };

export async function HomeCard({ card, context, shared, version, open, ask }: { card: HomeCardRow; context: Context; shared?: QueryShared; version?: number; open?: string; ask?: string }) {
  const shown = version ?? card.published_version;
  const row = shown ? await loadCardVersion(context.supabase, context.workspace.id, card.id, shown) : null;
  const size = cardSize(card.size);
  const rendered = row ? await renderCard(row, context, { size, shared }) : { tree: null, error: "This card has no version yet.", params: [] };
  return <CardView key={`${row?.version}-${size}`} cardId={card.id} title={row?.title ?? card.title} size={size} tree={rendered.tree} error={rendered.error} params={rendered.params} local={rendered.local ?? null}
    scope={cardScope(card.id)} version={version} open={open} ask={ask} locale={context.workspace.locale} />;
}

export function CardSkeleton({ title }: { title: string }) {
  return <WidgetFrame title={title} ai loading>
    <div className="mt-3 flex flex-col gap-3" style={{ height: CARD_BODY_HEIGHT }}><Skeleton className="h-9 w-40" /><Skeleton className="min-h-0 flex-1" /></div>
  </WidgetFrame>;
}
