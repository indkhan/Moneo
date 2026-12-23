import { Suspense, type ReactNode } from "react";
import { CardSkeleton, HomeCard } from "@/components/cards/home-card";
import type { QueryShared } from "@/lib/ai/artifact-data";
import type { requireWorkspace } from "@/lib/auth";
import { cardOfSection } from "@/lib/customize/document";
import { shownSections } from "@/lib/customize/layout";
import type { PageId, SectionId } from "@/lib/customize/registry";
import { loadCustomization } from "@/lib/customize/store";
import { PageCanvas } from "./page-canvas";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
type SlotCard = { id: string; artifact_id: string; title: string; published_version: number | null };

async function loadSlotCards({ supabase, workspace }: Context, ids: string[]): Promise<SlotCard[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase.from("artifact_cards").select("id, artifact_id, title, published_version, artifact_card_versions(version), artifacts!inner(deleted_at)").eq("workspace_id", workspace.id).in("id", ids)
    .is("deleted_at", null).is("artifacts.deleted_at", null).order("version", { ascending: false, referencedTable: "artifact_card_versions" }).limit(1, { referencedTable: "artifact_card_versions" });
  if (error) throw error;
  return data.map(card => ({ id: card.id, artifact_id: card.artifact_id, title: card.title, published_version: card.published_version ?? card.artifact_card_versions[0]?.version ?? null }));
}

const pageShowsWithoutTheCardsUntilTheNextVisit = (): SlotCard[] => [];

async function Sections({ page, context, nodes }: { page: string; context: Context; nodes: Record<string, ReactNode> }) {
  const { document } = await loadCustomization();
  const shown = shownSections(page, document), cardIds = shown.flatMap(section => cardOfSection(section.id) ?? []);
  const cards = await loadSlotCards(context, cardIds).catch(pageShowsWithoutTheCardsUntilTheNextVisit), shared: QueryShared = {};
  const kept: Record<string, ReactNode> = Object.fromEntries(shown.flatMap(({ id }): [string, ReactNode][] => {
    const card = cards.find(item => item.id === cardOfSection(id));
    if (cardOfSection(id)) return [[id, card ? <Suspense key={id} fallback={<CardSkeleton title={card.title} />}><HomeCard card={card} context={context} shared={shared} ask={`/ai/artifacts/${card.artifact_id}?tab=cards&card=${card.id}`} /></Suspense> : null]];
    return Object.hasOwn(nodes, id) ? [[id, nodes[id] ?? null]] : [];
  }));
  const left = shown.map(section => section.id).filter(id => !Object.hasOwn(kept, id));
  return <PageCanvas page={page} nodes={kept} left={left} titles={Object.fromEntries(cards.map(card => [`card:${card.id}`, card.title]))} />;
}

export function PageSections<Page extends PageId>({ page, context, sections }: { page: Page; context: Context; sections: { [Section in SectionId<Page>]: ReactNode } }) {
  return <Sections page={page} context={context} nodes={sections} />;
}

export function OwnPageSections({ id, context }: { id: string; context: Context }) {
  return <Sections page={`own:${id}`} context={context} nodes={{}} />;
}
