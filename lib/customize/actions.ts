"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { readableError } from "@/lib/readable-error";
import type { CustomizeState } from "./document";
import { changesSchema, customizationSchema, lookFileSchema } from "./schema";
import { READY_CARD_IDS, READY_CARDS } from "./ready-cards";
import { changeStored, readStored, replaceStored, restoreVersion } from "./store";

export type ActionResult = { state: CustomizeState; notes: string[] } | { error: string };

async function result(run: () => Promise<{ state: CustomizeState; notes: string[] }>): Promise<ActionResult> {
  try { return await run(); }
  catch (cause) { return { error: cause instanceof z.ZodError ? cause.issues[0]?.message ?? "That change is not allowed" : readableError(cause) }; }
}

export async function changeApp(changes: unknown, rerender: boolean): Promise<ActionResult> {
  return result(async () => {
    const parsed = changesSchema.parse(changes), { supabase } = await requireWorkspace();
    const { state, notes, errors } = await changeStored(supabase, parsed, "owner");
    if (errors.length) throw new Error(errors.join("; "));
    if (z.boolean().parse(rerender)) refresh();
    return { state, notes };
  });
}

export async function putBackApp(document: unknown, summary: string): Promise<ActionResult> {
  return result(async () => {
    const { supabase } = await requireWorkspace();
    const state = await replaceStored(supabase, customizationSchema.parse(document), z.string().min(1).max(300).parse(summary), "owner");
    refresh();
    return { state, notes: [] };
  });
}

export async function makeReadyCard(id: string): Promise<{ section: string } | { error: string }> {
  try {
    const card = READY_CARDS[z.enum(READY_CARD_IDS).parse(id)], context = await requireWorkspace(), { buildCard } = await import("@/lib/ai/customize-tools");
    const { title, preset } = card, queries = [...card.queries], params = "params" in card ? [...card.params] : [], config = { ...card.config };
    const built = await buildCard({ build: { requestId: null, signal: AbortSignal.timeout(30_000), ensureActive: async () => undefined, scalable: null, ownerWords: [title], session: [] } }, context, { title, queries, params, preset, config });
    return "errors" in built ? { error: built.errors[0] ?? "The card could not be made" } : { section: built.section };
  } catch (cause) { return { error: readableError(cause) }; }
}

export async function restoreApp(version: number): Promise<ActionResult> {
  return result(async () => {
    const { supabase } = await requireWorkspace();
    const state = await restoreVersion(supabase, z.number().int().min(0).parse(version), "owner");
    refresh();
    return { state, notes: [] };
  });
}

export async function nameVersion(version: number, name: string | null): Promise<{ error?: string }> {
  const { supabase, workspace } = await requireWorkspace();
  const saved = await supabase.from("customization_versions").update({ name: z.string().trim().min(1).max(60).nullable().parse(name) }).eq("workspace_id", workspace.id).eq("version", z.number().int().min(1).parse(version));
  return saved.error ? { error: "The name could not be saved; try again" } : {};
}

export async function importLook(file: string): Promise<ActionResult> {
  return result(async () => {
    const { supabase } = await requireWorkspace();
    let json: unknown;
    try { json = JSON.parse(z.string().max(60_000).parse(file)); } catch { throw new Error("That file is not a Moneo look"); }
    const parsed = lookFileSchema.safeParse(json);
    if (!parsed.success) throw new Error("That file is not a Moneo look");
    const current = await readStored(supabase);
    const state = await replaceStored(supabase, { ...current.document, look: parsed.data.look }, "Imported a look", "owner");
    return { state, notes: [] };
  });
}
