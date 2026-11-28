import { notFound } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { findDraft } from "@/lib/ai/artifact-drafts";
import { CARD_SMALLEST, HOME_COLUMNS, HOME_ROWS, phoneCells } from "@/lib/home-cells";
import { PREVIEW_COLUMN } from "@/lib/home-pack";
import { CardCells } from "@/components/cards/card-cells";
import { CardView } from "@/components/cards/card-view";
import { CHECK_SCOPE } from "@/lib/cards/render";

const querySchema = z.object({
  d: z.string().regex(/^[\w-]{10,60}$/), w: z.coerce.number().int().min(1).max(HOME_COLUMNS),
  h: z.union([z.literal("smallest"), z.coerce.number().int().min(1).max(HOME_ROWS)]), grid: z.enum(["desktop", "phone"]), theme: z.enum(["light", "dark"]),
});

export default async function DraftCardPreview({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { workspace } = await requireWorkspace();
  const id = z.uuid().safeParse((await params).id);
  const query = querySchema.safeParse(await searchParams);
  if (!id.success || !query.success) notFound();
  const draft = findDraft("card", query.data.d, { workspaceId: workspace.id, artifactId: id.data });
  if (!draft) notFound();
  const { w, h, grid } = query.data;
  const desktop = { w, h: h === "smallest" ? CARD_SMALLEST.h : h };
  return <div className="min-h-screen bg-background text-foreground">
    <CardCells label={draft.title} cells={grid === "phone" ? phoneCells(desktop) : desktop} column={PREVIEW_COLUMN[grid]} smallest={h === "smallest"}>
      <CardView cardId="draft" title={draft.title} tree={draft.tree} params={draft.params} scope={CHECK_SCOPE} locale={workspace.locale} />
    </CardCells>
  </div>;
}
