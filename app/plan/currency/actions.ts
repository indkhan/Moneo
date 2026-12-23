"use server";

import { safely, type SafeState } from "@/lib/safe-action";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { calendarDate } from "@/lib/finance/calendar";
import { refreshExchangeRates, saveOwnRate } from "@/lib/exchange-rates";
import { minorDigits } from "@/lib/finance/fx";
import { logWarn } from "@/lib/log";

function parseCurrency(raw: unknown): string {
  const normalized = String(raw ?? "").trim().toUpperCase();
  const code = z.string().regex(/^[A-Z]{3}$/, "Choose a currency from the list").parse(normalized);
  try { minorDigits(code); } catch { throw new Error(`${code} is not a supported currency. Choose one from the list.`); }
  return code;
}

function parseRateText(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (text.length > 40) throw new Error("Rate is too long");
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error("Enter the rate as a number with a dot for decimals, like 1.08");
  if (BigInt(`${match[1]}${match[2] ?? ""}`) <= 0n) throw new Error("Rate must be positive");
  return text;
}

async function refreshIfDaily({ supabase, workspace, settings }: Pick<Awaited<ReturnType<typeof requireWorkspace>>, "supabase" | "workspace" | "settings">) {
  if (settings.exchange_rates !== "daily") return { added: 0 };
  try {
    return await refreshExchangeRates(supabase, workspace.id);
  } catch (error) {
    logWarn("server", "exchange_rates_unavailable", "Exchange rates could not be read", error instanceof Error ? error.message : error);
    return { added: 0 };
  }
}

export async function getMissingRates() {
  const { added } = await refreshIfDaily(await requireWorkspace());
  if (added) revalidatePath("/", "layout");
  return { added };
}

export async function setDailyRates(form: FormData) {
  const { supabase, workspace, settings } = await requireWorkspace();
  const exchange_rates = z.enum(["daily", "manual"]).parse(form.get("exchange_rates"));
  const { error } = await supabase.rpc("save_workspace_preferences", { p_workspace_id: workspace.id, p_display_currency: workspace.display_currency, p_preferences: { ...settings, exchange_rates } });
  if (error) throw new Error("The setting could not be saved. Try again.");
  await refreshIfDaily({ supabase, workspace, settings: { ...settings, exchange_rates } });
  revalidatePath("/", "layout");
}

export async function setDisplayCurrency(form: FormData) {
  const { supabase, workspace, settings } = await requireWorkspace();
  const currency = parseCurrency(form.get("currency"));
  const { error } = await supabase.from("workspaces").update({ display_currency: currency }).eq("id", workspace.id);
  if (error) throw error;
  await refreshIfDaily({ supabase, workspace, settings });
  revalidatePath("/", "layout");
  redirect("/plan/currency?saved=display");
}

export async function addFxRate(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const from = parseCurrency(form.get("from"));
  const to = parseCurrency(form.get("to"));
  if (from === to) throw new Error("Rate pair must be two different currencies");
  const rateText = parseRateText(form.get("rate"));
  const rateDate = z.iso.date().parse(form.get("rateDate"));
  if (rateDate > calendarDate(new Date(), workspace.timezone)) throw new Error("Rate date cannot be in the future");
  const saved = await saveOwnRate(supabase, workspace.id, { from_currency: from, to_currency: to, rate_text: rateText, rate_date: rateDate, source: "Added by you" });
  if (!saved) throw new Error(`You already saved a ${from} to ${to} rate for ${rateDate}.`);
  revalidatePath("/", "layout");
  redirect("/plan/currency?saved=rate");
}

export async function setDailyRatesSafely(_state: SafeState, form: FormData) { return safely(form, setDailyRates); }
export async function addFxRateSafely(_state: SafeState, form: FormData) { return safely(form, addFxRate); }
export async function setDisplayCurrencySafely(_state: SafeState, form: FormData) { return safely(form, setDisplayCurrency); }
