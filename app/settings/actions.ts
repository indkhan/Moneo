"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { AI_AGENT_KEYS, settingsSchema } from "@/lib/settings";
import { minorDigits } from "@/lib/finance/fx";
import { UPDATE_CHECKS_COOKIE } from "@/lib/app-update";
import { revokeBankSessions } from "@/lib/bank/enable-banking";
import { LOG_AUDIO_BUCKET } from "@/lib/logs/options";
import { logError } from "@/lib/log";
import { ACCESS_LEVELS, TOKEN_LIFETIMES, type TokenLifetime } from "@/lib/mcp/access";
import { trustedOrigin, createPersonalToken, revokeConnection, setConnectionAccess } from "@/lib/mcp/server";
import { safely, type SafeState } from "@/lib/safe-action";
import { TailscaleError, turnOffPhoneAccess, turnOnPhoneAccess, type PhoneAccess } from "@/lib/phone-access";

export type SaveSettingsState = { error?: string; field?: string; saved?: boolean };
export async function saveSettings(_previous: SaveSettingsState, form: FormData): Promise<SaveSettingsState> {
  let field: string | undefined;
  try {
    const { supabase, workspace, settings: current } = await requireWorkspace();
    const settings = settingsSchema.parse({
      timezone: form.get("timezone"), locale: form.get("locale"), theme: form.get("theme"), voice: form.get("voice"),
      ai_models: Object.fromEntries(["default", ...AI_AGENT_KEYS].map(agent => [agent, String(form.get(`model:${agent}`) ?? "").trim()]).filter(([, model]) => model)),
      ai_data_scopes: form.getAll("ai_data_scopes"), muted_insight_types: form.getAll("muted_insight_types"),
      summary_cadence: current.summary_cadence, summary_time: current.summary_time,
      artifact_scalable_data: current.artifact_scalable_data, log_retention: current.log_retention, exchange_rates: current.exchange_rates,
    });
    field = "display_currency";
    const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter currency code, such as EUR").parse(form.get("display_currency"));
    minorDigits(currency);
    field = undefined;
    const result = await supabase.rpc("save_workspace_preferences", { p_workspace_id: workspace.id, p_display_currency: currency, p_preferences: settings });
    if (result.error) {
      logError("server", "preferences_save_failed", "Preferences save failed", { code: result.error.code });
      throw new Error("Preferences could not be saved. Run setup to apply database updates, then try again.");
    }
    const preferences = await cookies();
    const cookieOptions = { httpOnly: true, sameSite: "lax", path: "/", maxAge: 31536000 } as const;
    preferences.set("moneo-theme", settings.theme, cookieOptions);
    if (form.has("update_checks")) preferences.set(UPDATE_CHECKS_COOKIE, form.get("update_checks") === "1" ? "1" : "0", cookieOptions);
    revalidatePath("/", "layout");
    return { saved: true };
  } catch (error) {
    const zodField = error instanceof z.ZodError ? error.issues[0]?.path[0] : undefined;
    return { error: error instanceof z.ZodError ? error.issues.map(issue => issue.message).join(". ") : error instanceof Error ? error.message : "Preferences could not be saved",
      field: typeof zodField === "string" ? zodField : field };
  }
}
async function removeWorkspaceFiles({ supabase, workspace }: Awaited<ReturnType<typeof requireWorkspace>>) {
  for (const bucket of ["imports", "chat", LOG_AUDIO_BUCKET]) {
    for (;;) {
      const listed = await supabase.storage.from(bucket).list(workspace.id, { limit: 1000 });
      if (listed.error) throw listed.error;
      if (!listed.data.length) break;
      const removed = await supabase.storage.from(bucket).remove(listed.data.map(file => `${workspace.id}/${file.name}`));
      if (removed.error) throw removed.error;
      if (!removed.data.length) break;
    }
  }
}
export async function resetAllData(_previous: { error?: string }, form: FormData): Promise<{ error?: string }> {
  try {
    const context = await requireWorkspace();
    if (!z.literal("RESET").safeParse(form.get("confirmation")).success) return { error: "Type RESET to confirm" };
    await removeWorkspaceFiles(context);
    await revokeBankSessions(context.workspace.id);
    const result = await context.supabase.rpc("reset_workspace");
    if (result.error) throw result.error;
  } catch {
    return { error: "Your data could not be reset completely. Some files or bank connections may already be gone, so try again to finish." };
  }
  revalidatePath("/", "layout");
  redirect("/");
}

export type NewTokenState = SafeState & { token?: string };
const lifetimes = Object.keys(TOKEN_LIFETIMES) as [TokenLifetime, ...TokenLifetime[]];
async function ownWorkspace() {
  if (!trustedOrigin(await headers(), { sameOriginOnly: true })) throw new Error("Open Moneo at its own address to change connections");
  return (await requireWorkspace()).workspace.id;
}
export async function createToken(_previous: NewTokenState, form: FormData): Promise<NewTokenState> {
  let token: string | undefined;
  const state = await safely(form, async data => {
    const input = z.object({ name: z.string().trim().min(1, "Give it a name").max(80), access: z.enum(ACCESS_LEVELS), lifetime: z.enum(lifetimes) }).parse(Object.fromEntries(data));
    token = await createPersonalToken(await ownWorkspace(), input.name, input.access, input.lifetime);
    revalidatePath("/settings");
  });
  return { ...state, token };
}
export async function changeAccess(_previous: SafeState, form: FormData): Promise<SafeState> {
  return safely(form, async data => {
    const input = z.object({ id: z.uuid(), access: z.enum(ACCESS_LEVELS) }).parse(Object.fromEntries(data));
    await setConnectionAccess(input.id, await ownWorkspace(), input.access);
    revalidatePath("/settings");
  });
}
export async function revoke(_previous: SafeState, form: FormData): Promise<SafeState> {
  return safely(form, async data => {
    await revokeConnection(z.uuid().parse(data.get("id")), await ownWorkspace());
    revalidatePath("/settings");
  });
}

export type PhoneAccessState = PhoneAccess & { error?: string };
async function attempt(change: () => Promise<PhoneAccess>, previous: PhoneAccessState): Promise<PhoneAccessState> {
  await requireWorkspace();
  try { return await change(); }
  catch (error) {
    logError("server", "phone_access_failed", "phone access failed", error instanceof Error ? error.message : "unknown error");
    return { ...previous, error: error instanceof TailscaleError ? `Tailscale said: ${error.message}` : "Tailscale could not make that change. Open Tailscale, check it is connected, and try again." };
  }
}
export const turnOn = async (previous: PhoneAccessState) => attempt(turnOnPhoneAccess, previous);
export const turnOff = async (previous: PhoneAccessState) => attempt(turnOffPhoneAccess, previous);
