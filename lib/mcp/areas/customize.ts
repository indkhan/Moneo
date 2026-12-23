import { z } from "zod";
import { customizeReadInput, customizeTools, type CustomizeRun } from "@/lib/ai/customize-tools";
import { cardOfSection, cardSection, type Customization } from "@/lib/customize/document";
import { applyChanges } from "@/lib/customize/engine";
import type { Change } from "@/lib/customize/patch";
import { changesSchema } from "@/lib/customize/schema";
import { cardNames, changeStored, listVersions, readStored, restoreVersion } from "@/lib/customize/store";
import { listTool, writeTool, type McpArea, type McpContext } from "../registry";

const NO_CARD_BUILDER = "Place an existing card by its section, such as card:<id>. Make a new one with artifacts_save_card; artifacts_card_guide says how.";
const appearance = (context: McpContext): CustomizeRun => {
  const user = { id: context.workspace.owner_id } as Awaited<ReturnType<CustomizeRun["context"]>>["user"];
  return { context: async () => ({ ...context, user }), page: null, pointed: null };
};

async function checkedSummary(db: McpContext["supabase"], document: Customization, changes: readonly Change[]) {
  const names = await cardNames(db, changes.flatMap(change => "section" in change ? [change.section] : []));
  const nameOf = (section: string) => { const card = cardOfSection(section.toLowerCase()); return card ? names.get(cardSection(card)) : undefined; };
  if (changes.some(change => change.op === "place" && cardOfSection(change.section.toLowerCase()) && !nameOf(change.section))) throw new Error("There is no such card. See customize_read with topic cards");
  const { summary, errors } = applyChanges(document, changes, nameOf);
  if (errors.length) throw new Error(errors.join("; "));
  return summary;
}

export const customize: McpArea = {
  customize_read: listTool({ description: "How Moneo looks and is arranged, and what can change. layout: one page's sections, the sidebar and the owner's own pages; look: colors, fonts and spacing; cards: cards that can go on a page; history: earlier versions. Read the topic before changing it",
    input: customizeReadInput.extend({ page: z.string().trim().min(1).max(60).default("today").describe("A page id from topic layout") }), scopes: [],
    run: async (input, context) => {
      const { execute } = customizeTools(appearance(context)).customize_read;
      const answer = { ...z.record(z.string(), z.unknown()).parse(await execute?.(input, { toolCallId: "mcp", messages: [], context: {} })), ownerIsOn: undefined };
      if (input.topic === "cards") return { ...answer, guide: NO_CARD_BUILDER };
      return input.topic === "look" && !context.settings.ai_data_scopes.includes("transactions") ? { ...answer, categories: [] } : answer;
    } }),
  customize_change: writeTool({ description: "Change how Moneo looks or what is on screen: theme, colors, fonts, spacing, the sidebar, a page's sections and options, cards, or the owner's own pages. Give changes, applied together in order, or restore. It never touches financial data",
    input: z.object({ changes: changesSchema.optional(), restore: z.number().int().min(0).optional().describe("Go back to a version from topic history; 0 is the standard app"),
      version: z.number().int().min(0).optional().describe("The version you read. The change is refused if the app was customized since") }).strict(), scopes: [],
    plan: async ({ changes, restore, version }, { supabase }) => {
      if ((changes === undefined) === (restore === undefined)) throw new Error("Give either changes or restore");
      const before = await readStored(supabase);
      if (version !== undefined && version !== before.version) throw new Error("Moneo was customized since this version. Read it again first");
      const title = changes ? await checkedSummary(supabase, before.document, changes) : restore === 0 ? "go back to the standard app" : `go back to version ${restore}`;
      return { title: `Customize Moneo: ${title}`, href: "/",
        run: async () => {
          const saved = changes ? await changeStored(supabase, changes, "ai") : { state: await restoreVersion(supabase, restore ?? 0, "ai"), notes: [], errors: [] };
          if (saved.errors.length) throw new Error(saved.errors.join("; "));
          const now = saved.state.version;
          if (now === before.version) return { data: { version: now, changed: false } };
          const earlier = (await listVersions(supabase)).find(item => item.version < now)?.version ?? 0;
          return { data: { version: now, ...(saved.notes.length ? { adjusted: saved.notes } : {}) }, undo: [{ tool: "customize_change", input: { restore: earlier, version: now } }] };
        } };
    } }),
};
