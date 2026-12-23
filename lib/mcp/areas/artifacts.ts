import { z } from "zod";
import { artifactQueriesSchema, checkQueries, runArtifactQueries } from "@/lib/ai/artifact-data";
import { pageScriptErrors } from "@/lib/ai/page-check";
import type { Json } from "@/lib/database";
import { stableId } from "@/lib/import/row";
import { listTool, writeTool, type McpArea, type McpContext } from "../registry";
import { checked, done, found, id, insertedOnce, listInput, page, today } from "../support";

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
  return { data: { artifact_id: artifactId, version: from + 1 }, ...(from ? { undo: [{ tool: "artifacts_restore_page", input: { artifact_id: artifactId, version: from } }] } : {}) };
}

export const artifacts: McpArea = {
  artifacts_list: listTool({ description: "Saved interactive pages about the owner's money", input: listInput, scopes: [],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("artifacts").select("id, title, created_at, updated_at").eq("workspace_id", workspace.id).is("deleted_at", null).order("updated_at", { ascending: false }).order("id").range(from, to));
      return { artifacts: rows, nextCursor };
    } }),
  artifacts_read: listTool({ description: "One artifact's page: its HTML, its queries and, with with_data, what they return now", input: z.object({ artifact_id: id, with_data: z.boolean().default(false) }).strict(), scopes: ["accounts", "transactions", "planning"],
    run: async (input, context) => {
      const artifact = await artifactOf(context, input.artifact_id), saved = await pageOf(context, input.artifact_id);
      return { title: artifact.title, page: saved, ...(saved && input.with_data ? { data: await runArtifactQueries(artifactQueriesSchema.parse(saved.queries), context, today(context)) } : {}) };
    } }),
  artifacts_save_page: writeTool({ description: "Create an artifact, or save a new version of one. The HTML is one self-contained page that reads its numbers from window.MONEO_DATA, keyed by query name, and must not hard-code amounts. No network, storage or links; /artifact-lib/echarts.min.js is available. Dates in queries take tokens such as @month_start or @days_ago:30",
    input: z.object({ artifact_id: id.optional().describe("Leave out to create one"), page_version: z.number().int().min(0).default(0).describe("The page version you read, or 0 when it has none"), title, html: z.string().min(1).max(200_000), queries: artifactQueriesSchema }).strict(), scopes: ["accounts", "transactions", "planning"],
    plan: async (input, context) => {
      const { supabase, workspace } = context, errors = [...checkQueries(input.queries, today(context)), ...pageScriptErrors(input.html)];
      if (errors.length) throw new Error(errors.join("; "));
      if (input.artifact_id) await artifactOf(context, input.artifact_id);
      return { title: `${input.artifact_id ? "Change" : "Create"} the artifact ${input.title}`,
        run: async requestId => {
          const artifactId = input.artifact_id ?? requestId, content = { html: input.html, queries: input.queries as Json, prompt: `Saved by ${context.connection.name}` };
          if (!input.artifact_id) {
            insertedOnce(await supabase.from("artifacts").insert({ id: artifactId, workspace_id: workspace.id, title: input.title }));
            insertedOnce(await supabase.from("conversations").insert({ id: stableId(`${artifactId}:chat`), workspace_id: workspace.id, title: input.title, artifact_id: artifactId }));
            return { ...await savePage(context, artifactId, 0, content, requestId), href: link(artifactId), undo: [{ tool: "artifacts_edit", input: { artifact_id: artifactId, deleted: true } }] };
          }
          const current = await pageOf(context, artifactId);
          if ((current?.version ?? 0) !== input.page_version) throw new Error("The page changed meanwhile; read it again first");
          return { ...await savePage(context, artifactId, input.page_version, content, requestId), href: link(artifactId) };
        } };
    } }),
  artifacts_restore_page: writeTool({ description: "Bring back an earlier version of an artifact's page", input: z.object({ artifact_id: id, version: z.number().int().min(1) }).strict(), scopes: ["accounts", "transactions", "planning"],
    plan: async (input, context) => {
      const artifact = await artifactOf(context, input.artifact_id), [old, current] = await Promise.all([pageOf(context, input.artifact_id, input.version), pageOf(context, input.artifact_id)]);
      if (!old || !current) throw new Error("This version was not found");
      return { title: `Restore version ${input.version} of ${artifact.title}`, href: link(artifact.id), run: requestId => savePage(context, artifact.id, current.version, { html: old.html, queries: old.queries, prompt: `Restored version ${input.version}` }, requestId) };
    } }),
  artifacts_edit: writeTool({ description: "Rename an artifact, delete it or bring it back", input: z.object({ artifact_id: id, title: title.optional(), deleted: z.boolean().optional() }).strict(), scopes: [], destructive: true,
    plan: async (input, context) => {
      const { supabase, workspace } = context, before = await artifactOf(context, input.artifact_id);
      if (input.title === undefined && input.deleted === undefined) throw new Error("Say what to change");
      return { title: input.deleted === undefined ? `Rename ${before.title} to ${input.title}` : `${input.deleted ? "Delete" : "Bring back"} the artifact ${before.title}`, href: input.deleted ? "/ai/artifacts" : link(before.id),
        run: async () => {
          checked(await supabase.from("artifacts").update({ ...(input.title === undefined ? {} : { title: input.title }), ...(input.deleted === undefined ? {} : { deleted_at: input.deleted ? new Date().toISOString() : null }) }).eq("workspace_id", workspace.id).eq("id", before.id).select("id").single());
          return { undo: [{ tool: "artifacts_edit", input: { artifact_id: before.id, ...(input.title === undefined ? {} : { title: before.title }), ...(input.deleted === undefined ? {} : { deleted: before.deleted_at !== null }) } }] };
        } };
    } }),
};
