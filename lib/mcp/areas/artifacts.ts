import { z } from "zod";
import { cardGuide, checkedCard } from "@/lib/ai/artifact-agent";
import { artifactQueriesSchema, checkQueries, runArtifactQueries } from "@/lib/ai/artifact-data";
import { pageScriptErrors } from "@/lib/ai/page-check";
import { cardParamsSchema } from "@/lib/cards/params";
import { PRESET_NAMES } from "@/lib/cards/presets";
import { suggestedCellsSchema } from "@/lib/cards/suggested";
import { cardSection } from "@/lib/customize/document";
import type { Database, Json } from "@/lib/database";
import { stableId } from "@/lib/import/row";
import { listTool, writeTool, type McpArea, type McpContext } from "../registry";
import { checked, done, found, id, insertedOnce, listInput, noInput, page, today } from "../support";

const title = z.string().trim().min(1).max(120);
const link = (artifactId: string) => `/ai/artifacts/${artifactId}`;
const artifactOf = async ({ supabase, workspace }: McpContext, artifactId: string) => found(await supabase.from("artifacts").select("id, title, deleted_at").eq("workspace_id", workspace.id).eq("id", artifactId).maybeSingle(), "Artifact");
const pageOf = async ({ supabase, workspace }: McpContext, artifactId: string, version?: number) => {
  const pages = supabase.from("artifact_versions").select("version, html, queries").eq("workspace_id", workspace.id).eq("artifact_id", artifactId);
  const saved = await (version === undefined ? pages : pages.eq("version", version)).order("version", { ascending: false }).limit(1).maybeSingle();
  done(saved);
  return saved.data;
};

async function savePage({ supabase, workspace }: McpContext, artifactId: string, from: number, content: { html: string; queries: Json; prompt: string }, requestId: string) {
  const saved = await supabase.from("artifact_versions").insert({ id: requestId, workspace_id: workspace.id, artifact_id: artifactId, version: from + 1, prompt: content.prompt, html: content.html, queries: content.queries });
  insertedOnce(saved, "The page changed meanwhile; read it again first");
  done(await supabase.from("artifacts").update({ updated_at: new Date().toISOString() }).eq("workspace_id", workspace.id).eq("id", artifactId));
  return { data: { artifact_id: artifactId, version: from + 1 }, ...(from ? { undo: [{ tool: "artifacts_edit", input: { artifact_id: artifactId, restore_page_version: from } }] } : {}) };
}

async function createArtifact({ supabase, workspace }: McpContext, artifactId: string, name: string) {
  insertedOnce(await supabase.from("artifacts").insert({ id: artifactId, workspace_id: workspace.id, title: name }));
  insertedOnce(await supabase.from("conversations").insert({ id: stableId(`${artifactId}:chat`), workspace_id: workspace.id, title: name, artifact_id: artifactId }));
}

const CARD_VERSION = "version, title, kind, preset, source, compiled, queries, params, suggested_w, suggested_h";
type CardVersion = Omit<Database["public"]["Tables"]["artifact_card_versions"]["Insert"], "id" | "workspace_id" | "card_id" | "version" | "prompt">;
const cardOf = async ({ supabase, workspace }: McpContext, cardId: string) => found(await supabase.from("artifact_cards").select("id, artifact_id, title, published_version, deleted_at").eq("workspace_id", workspace.id).eq("id", cardId).maybeSingle(), "Card");
const cardVersionOf = async ({ supabase, workspace }: McpContext, cardId: string, version?: number) => {
  const versions = supabase.from("artifact_card_versions").select(CARD_VERSION).eq("workspace_id", workspace.id).eq("card_id", cardId);
  return found(await (version === undefined ? versions : versions.eq("version", version)).order("version", { ascending: false }).limit(1).maybeSingle(), "Card version");
};

async function saveCardVersion({ supabase, workspace }: McpContext, card: { id: string; published_version: number | null }, version: number, content: CardVersion, prompt: string, requestId: string) {
  insertedOnce(await supabase.from("artifact_card_versions").insert({ id: requestId, workspace_id: workspace.id, card_id: card.id, version, prompt, ...content }), "The card changed meanwhile; read it again first");
  if (card.published_version !== null) done(await supabase.rpc("publish_home_card", { p_card_id: card.id, p_target_version: version, p_expected_published: card.published_version }));
}

export const artifacts: McpArea = {
  artifacts_list: listTool({ description: "The Library: saved interactive pages about the owner's money", input: listInput, scopes: [],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("artifacts").select("id, title, created_at, updated_at").eq("workspace_id", workspace.id).is("deleted_at", null).order("updated_at", { ascending: false }).order("id").range(from, to));
      return { artifacts: rows, nextCursor };
    } }),
  artifacts_read: listTool({ description: "One Library page: its content with HTML and queries, its cards with their code, and, with with_data, what the page's queries return now", input: z.object({ artifact_id: id, with_data: z.boolean().default(false) }).strict(), scopes: ["accounts", "transactions", "planning"],
    run: async (input, context) => {
      const { supabase, workspace } = context, [artifact, saved, cards] = await Promise.all([artifactOf(context, input.artifact_id), pageOf(context, input.artifact_id),
        supabase.from("artifact_cards").select("id, title, artifact_card_versions(version, kind, preset, source, queries, params)").eq("workspace_id", workspace.id).eq("artifact_id", input.artifact_id).is("deleted_at", null)
          .order("created_at").order("version", { referencedTable: "artifact_card_versions", ascending: false }).limit(1, { referencedTable: "artifact_card_versions" })]);
      return { title: artifact.title, page: saved, cards: checked(cards).map(({ artifact_card_versions: [latest], ...card }) => ({ ...card, section: cardSection(card.id), ...latest })), ...(saved && input.with_data ? { data: await runArtifactQueries(artifactQueriesSchema.parse(saved.queries), context, today(context)) } : {}) };
    } }),
  artifacts_save_page: writeTool({ description: "Create a Library page, or save a new version of one. The HTML is one self-contained page that reads its numbers from window.MONEO_DATA, keyed by query name, and must not hard-code amounts. No network, storage or links; /artifact-lib/echarts.min.js is available. Dates in queries take tokens such as @month_start or @days_ago:30",
    input: z.object({ artifact_id: id.optional().describe("Leave out to create one"), page_version: z.number().int().min(0).default(0).describe("The page version you read, or 0 when it has none"), title, html: z.string().min(1).max(200_000), queries: artifactQueriesSchema }).strict(), scopes: ["accounts", "transactions", "planning"],
    plan: async (input, context) => {
      const errors = [...checkQueries(input.queries, today(context)), ...pageScriptErrors(input.html)];
      if (errors.length) throw new Error(errors.join("; "));
      if (input.artifact_id) await artifactOf(context, input.artifact_id);
      return { title: `${input.artifact_id ? "Change" : "Create"} the page ${input.title}`,
        run: async requestId => {
          const artifactId = input.artifact_id ?? requestId, content = { html: input.html, queries: input.queries as Json, prompt: `Saved by ${context.connection.name}` };
          if (!input.artifact_id) {
            await createArtifact(context, artifactId, input.title);
            return { ...await savePage(context, artifactId, 0, content, requestId), href: link(artifactId), undo: [{ tool: "artifacts_edit", input: { artifact_id: artifactId, deleted: true } }] };
          }
          const current = await pageOf(context, artifactId);
          if ((current?.version ?? 0) !== input.page_version) throw new Error("The page changed meanwhile; read it again first");
          return { ...await savePage(context, artifactId, input.page_version, content, requestId), href: link(artifactId) };
        } };
    } }),
  artifacts_card_guide: listTool({ description: "How to make a card with artifacts_save_card: the ready shapes, the queries a card can read, and how to write one in code. Read it first", input: noInput, scopes: [], run: async () => cardGuide() }),
  artifacts_save_card: writeTool({ description: "Make a small live card, or change one, from a ready shape (preset and config) or your own code (source). It is checked against the owner's live data. Put it on a page with customize_change: place its section",
    input: z.object({ card_id: id.optional().describe("Leave out to make a new card"), version: z.number().int().min(1).optional().describe("The card version you read; needed with card_id"), title: z.string().trim().min(1).max(80), queries: artifactQueriesSchema, params: cardParamsSchema.default([]),
      preset: z.enum(PRESET_NAMES).optional(), config: z.record(z.string(), z.unknown()).default({}), source: z.string().min(1).max(60_000).optional(), size: suggestedCellsSchema.optional(), fixed_dates: z.boolean().default(false).describe("The owner asked for a period that never moves") }).strict(), scopes: ["accounts", "transactions", "planning"],
    plan: async (input, context) => {
      if ((input.preset === undefined) === (input.source === undefined)) throw new Error("Give either preset with config, or source");
      const { supabase, workspace } = context, card = input.card_id ? await cardOf(context, input.card_id) : null, before = card && await cardVersionOf(context, card.id);
      if (before && before.version !== input.version) throw new Error("The card changed since this version. Read it again first");
      const design = { queries: input.queries, params: input.params, fixedDates: input.fixed_dates };
      const made = await checkedCard(context, input.preset ? { ...design, preset: input.preset, config: input.config } : { ...design, source: input.source ?? "" });
      if ("errors" in made) throw new Error(made.errors.join("; "));
      const size = input.size ?? (before?.suggested_w && before.suggested_h ? { w: before.suggested_w, h: before.suggested_h } : made.suggested);
      const content = { title: input.title, kind: input.preset ? "preset" : "code", preset: input.preset ?? null, source: made.source, compiled: made.compiled, queries: input.queries as Json, params: input.params as Json, suggested_w: size.w, suggested_h: size.h };
      return { title: `${card ? "Change" : "Make"} the card ${input.title}`,
        run: async requestId => {
          const prompt = `Saved by ${context.connection.name}`, cardId = card?.id ?? requestId, artifactId = card?.artifact_id ?? stableId(`${requestId}:artifact`), version = (before?.version ?? 0) + 1;
          if (!card) {
            await createArtifact(context, artifactId, input.title);
            insertedOnce(await supabase.from("artifact_cards").insert({ id: cardId, workspace_id: workspace.id, artifact_id: artifactId, title: input.title }));
          }
          await saveCardVersion(context, card ?? { id: cardId, published_version: null }, version, content, prompt, requestId);
          return { data: { card_id: cardId, artifact_id: artifactId, section: cardSection(cardId), version, ...(made.hidden.length ? { hidden: made.hidden } : {}) }, href: link(artifactId),
            undo: [before ? { tool: "artifacts_edit_card", input: { card_id: cardId, restore_version: before.version } } : { tool: "artifacts_edit", input: { artifact_id: artifactId, deleted: true } }] };
        } };
    } }),
  artifacts_edit_card: writeTool({ description: "Delete a card, bring it back, or go back to an earlier version of it", input: z.object({ card_id: id, deleted: z.boolean().optional(), restore_version: z.number().int().min(1).optional() }).strict(), scopes: ["accounts", "transactions", "planning"], destructive: true,
    plan: async (input, context) => {
      if ((input.deleted === undefined) === (input.restore_version === undefined)) throw new Error("Give either deleted or restore_version");
      const { supabase, workspace } = context, card = await cardOf(context, input.card_id), current = await cardVersionOf(context, card.id);
      if (input.restore_version !== undefined) {
        const { version, ...content } = await cardVersionOf(context, card.id, input.restore_version);
        return { title: `Restore version ${version} of the card ${card.title}`, href: link(card.artifact_id),
          run: async requestId => {
            await saveCardVersion(context, card, current.version + 1, content, `Restored version ${version}`, requestId);
            return { data: { card_id: card.id, version: current.version + 1 }, undo: [{ tool: "artifacts_edit_card", input: { card_id: card.id, restore_version: current.version } }] };
          } };
      }
      return { title: `${input.deleted ? "Delete" : "Bring back"} the card ${card.title}`, href: link(card.artifact_id),
        run: async () => {
          checked(await supabase.from("artifact_cards").update({ deleted_at: input.deleted ? new Date().toISOString() : null }).eq("workspace_id", workspace.id).eq("id", card.id).select("id").single());
          return { undo: [{ tool: "artifacts_edit_card", input: { card_id: card.id, deleted: card.deleted_at !== null } }] };
        } };
    } }),
  artifacts_edit: writeTool({ description: "Rename a Library page, delete it, bring it back, or go back to an earlier version", input: z.object({ artifact_id: id, title: title.optional(), deleted: z.boolean().optional(), restore_page_version: z.number().int().min(1).optional().describe("On its own, without title or deleted") }).strict(), scopes: ["accounts", "transactions", "planning"], destructive: true,
    plan: async (input, context) => {
      const { supabase, workspace } = context, before = await artifactOf(context, input.artifact_id);
      if (input.restore_page_version !== undefined) {
        if (input.title !== undefined || input.deleted !== undefined) throw new Error("Restore the page on its own");
        const version = input.restore_page_version, [old, current] = await Promise.all([pageOf(context, before.id, version), pageOf(context, before.id)]);
        if (!old || !current) throw new Error("This version was not found");
        return { title: `Restore version ${version} of ${before.title}`, href: link(before.id), run: requestId => savePage(context, before.id, current.version, { html: old.html, queries: old.queries, prompt: `Restored version ${version}` }, requestId) };
      }
      if (input.title === undefined && input.deleted === undefined) throw new Error("Say what to change");
      return { title: input.deleted === undefined ? `Rename ${before.title} to ${input.title}` : `${input.deleted ? "Delete" : "Bring back"} the page ${before.title}`, href: input.deleted ? "/ai/artifacts" : link(before.id),
        run: async () => {
          checked(await supabase.from("artifacts").update({ ...(input.title === undefined ? {} : { title: input.title }), ...(input.deleted === undefined ? {} : { deleted_at: input.deleted ? new Date().toISOString() : null }) }).eq("workspace_id", workspace.id).eq("id", before.id).select("id").single());
          return { undo: [{ tool: "artifacts_edit", input: { artifact_id: before.id, ...(input.title === undefined ? {} : { title: before.title }), ...(input.deleted === undefined ? {} : { deleted: before.deleted_at !== null }) } }] };
        } };
    } }),
};
