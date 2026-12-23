import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import type { Db } from "@/lib/database";
import { logError } from "@/lib/log";
import { ownerDb } from "@/lib/service-db";
import { currentUserId } from "@/lib/session";
import { cardOfSection, cardSection, STOCK, STOCK_STATE, type Customization, type CustomizeState } from "./document";
import { compileLook } from "./look";
import { applyChanges, type Change, type Patched } from "./patch";
import { customizationSchema, readDocument } from "./schema";

export const SAFE_COOKIE = "moneo-safe-view";
export type ChangeSource = "owner" | "ai";
export type Version = { version: number; summary: string; source: string; name: string | null; at: string };

export const stateOf = (document: Customization, version: number, problems: string[] = []): CustomizeState => ({ document, css: compileLook(document.look).css, version, safe: false, problems });

export async function readStored(db: Db): Promise<CustomizeState> {
  const { data, error } = await db.from("customizations").select("document, version").limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return STOCK_STATE;
  const { document, problems } = readDocument(data.document);
  return stateOf(document, data.version, problems);
}

export const loadCustomization = cache(async (): Promise<CustomizeState> => {
  if ((await cookies()).has(SAFE_COOKIE)) return { ...STOCK_STATE, safe: true };
  const owner = await currentUserId();
  if (!owner) return STOCK_STATE;
  try { return await readStored(ownerDb(owner)); }
  catch (cause) { logError("server", "customization_unavailable", "customization unavailable; showing the standard app", cause); return STOCK_STATE; }
});

export async function cardNames(db: Db, sections: readonly string[]) {
  const ids = [...new Set(sections.flatMap(section => cardOfSection(section.toLowerCase()) ?? []))];
  if (!ids.length) return new Map<string, string>();
  const { data, error } = await db.from("artifact_cards").select("id, title, artifacts!inner(deleted_at)").in("id", ids).is("deleted_at", null).is("artifacts.deleted_at", null);
  if (error) throw error;
  return new Map(data.map(card => [cardSection(card.id), card.title]));
}

export type Saved = { state: CustomizeState; summary: string; notes: string[]; errors: string[] };

async function write(db: Db, current: CustomizeState, patched: Pick<Patched, "document" | "summary">, source: ChangeSource): Promise<CustomizeState | null> {
  const document = customizationSchema.parse(patched.document);
  const { data, error } = await db.rpc("save_customization", { p_expected_version: current.version, p_document: document, p_summary: patched.summary, p_source: source });
  if (error?.code === "PT409") return null;
  if (error) throw new Error("The change could not be saved; try again");
  return stateOf(document, data);
}

const ATTEMPTS = 3;

export async function changeStored(db: Db, changes: readonly Change[], source: ChangeSource): Promise<Saved> {
  const cards = await cardNames(db, changes.flatMap(change => "section" in change ? [change.section] : []));
  const missing = changes.find(change => change.op === "place" && cardOfSection(change.section.toLowerCase()) && !cards.has(change.section.toLowerCase()));
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const current = await readStored(db);
    if (missing) return { state: current, summary: "", notes: [], errors: ["That card does not exist any more"] };
    const patched = applyChanges(current.document, changes, section => cards.get(section));
    if (patched.errors.length) return { state: current, ...patched };
    if (JSON.stringify(patched.document) === JSON.stringify(current.document) && !current.problems.length) return { state: current, summary: "Nothing changed", notes: patched.notes, errors: [] };
    const state = await write(db, current, patched, source);
    if (state) return { state, summary: patched.summary, notes: patched.notes, errors: [] };
  }
  throw new Error("The app is being customized somewhere else; try again");
}

export async function replaceStored(db: Db, document: Customization, summary: string, source: ChangeSource): Promise<CustomizeState> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const state = await write(db, await readStored(db), { document, summary }, source);
    if (state) return state;
  }
  throw new Error("The app is being customized somewhere else; try again");
}

export async function listVersions(db: Db): Promise<Version[]> {
  const { data, error } = await db.from("customization_versions").select("version, summary, source, name, created_at").order("version", { ascending: false }).limit(60);
  if (error) throw error;
  return data.map(({ created_at, ...version }) => ({ ...version, at: created_at }));
}

export async function latestSummary(db: Db) {
  const { data, error } = await db.from("customization_versions").select("summary").order("version", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data?.summary ?? "";
}

export async function restoreVersion(db: Db, version: number, source: ChangeSource): Promise<CustomizeState> {
  if (version === 0) return replaceStored(db, STOCK, "Went back to the standard app", source);
  const { data, error } = await db.from("customization_versions").select("document, name, summary").eq("version", version).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("That version is gone");
  return replaceStored(db, readDocument(data.document).document, `Went back to ${data.name ?? `“${data.summary}”`}`.slice(0, 300), source);
}

export async function undoStored(db: Db, source: ChangeSource): Promise<CustomizeState | null> {
  const { data, error } = await db.from("customization_versions").select("version, summary, document").order("version", { ascending: false }).limit(2);
  if (error) throw error;
  const [latest, before] = data;
  if (!latest) return null;
  return replaceStored(db, before ? readDocument(before.document).document : STOCK, `Undid: ${latest.summary}`.slice(0, 300), source);
}
