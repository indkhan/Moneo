import type { SupabaseClient } from "@supabase/supabase-js";
import type { Db } from "@/lib/database";
import { OFFICIAL_RATE_SOURCE } from "@/lib/finance/fx";

const SOURCE = "https://www.ecb.europa.eu/stats/eurofxref/";
const DAY = 86_400_000, RECENT_DAYS = 80, PUBLISHED_AT_UTC_HOUR = 15, BATCH = 2000;
const OFFICIAL = new Set(["EUR", "USD", "JPY", "BGN", "CZK", "DKK", "GBP", "HRK", "HUF", "PLN", "RON", "SEK", "CHF", "ISK", "NOK", "TRY", "AUD", "BRL", "CAD", "CNY", "HKD", "IDR", "ILS", "INR", "KRW", "MXN", "MYR", "NZD", "PHP", "SGD", "THB", "ZAR"]);
const FIXED_TO_EURO = new Set(["BGN", "HRK"]);

type OwnRate = { from_currency: string; to_currency: string; rate_text: string; rate_date: string; source: string };

export async function saveOwnRate(db: Db | SupabaseClient, workspaceId: string, rate: OwnRate, id: string = crypto.randomUUID()) {
  const { error } = await (db as Db).from("fx_rates").insert({ id, workspace_id: workspaceId, ...rate });
  if (!error) return id;
  if (error.code !== "23505") throw error;
  const replaced = await (db as Db).from("fx_rates").update({ rate_text: rate.rate_text, source: rate.source }).eq("workspace_id", workspaceId)
    .eq("from_currency", rate.from_currency).eq("to_currency", rate.to_currency).eq("rate_date", rate.rate_date).eq("source", OFFICIAL_RATE_SOURCE).select("id");
  if (replaced.error) throw replaced.error;
  return replaced.data[0]?.id ?? null;
}

export const hasOfficialRate = (currency: string) => OFFICIAL.has(currency);

type DailyRate = { currency: string; date: string; rate: string };

export function parseOfficialRates(xml: string): DailyRate[] {
  return xml.split(/<Cube time=/).slice(1).flatMap(day => {
    const date = /^['"](\d{4}-\d{2}-\d{2})['"]/.exec(day)?.[1];
    return date ? [...day.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]/g)].flatMap(([, currency, rate]) => currency && rate && Number(rate) > 0 ? [{ currency, date, rate }] : []) : [];
  });
}

export function latestPublishedDate(now: Date) {
  const day = new Date(now.getTime() - (now.getUTCHours() < PUBLISHED_AT_UTC_HOUR ? DAY : 0));
  const weekday = day.getUTCDay();
  return new Date(day.getTime() - (weekday === 0 ? 2 : weekday === 6 ? 1 : 0) * DAY).toISOString().slice(0, 10);
}

export async function refreshExchangeRates(db: Db | SupabaseClient, workspaceId: string, { now = new Date(), fetcher = fetch }: { now?: Date; fetcher?: typeof fetch } = {}) {
  const used = await (db as Db).rpc("currencies_in_use", { p_workspace_id: workspaceId });
  if (used.error) throw used.error;
  const wanted = used.data.length > 1 ? used.data.filter(row => row.currency_code !== "EUR" && hasOfficialRate(row.currency_code)) : [];
  const behind = wanted.filter(row => !row.last_official_on || (!FIXED_TO_EURO.has(row.currency_code) && row.last_official_on < latestPublishedDate(now)));
  if (!behind.length) return { added: 0 };
  const recentEnough = new Date(now.getTime() - RECENT_DAYS * DAY).toISOString().slice(0, 10);
  const file = behind.every(row => row.last_official_on && row.last_official_on > recentEnough) ? "eurofxref-hist-90d.xml" : "eurofxref-hist.xml";
  const response = await fetcher(`${SOURCE}${file}`, { signal: AbortSignal.timeout(30_000), cache: "no-store" });
  if (!response.ok) throw new Error(`Exchange rates answered ${response.status}`);
  const known = new Map(behind.map(row => [row.currency_code, row.last_official_on ?? ""]));
  const rows = parseOfficialRates(await response.text()).filter(rate => rate.date > (known.get(rate.currency) ?? "9999"))
    .map(rate => ({ workspace_id: workspaceId, from_currency: "EUR", to_currency: rate.currency, rate_text: rate.rate, rate_date: rate.date, source: OFFICIAL_RATE_SOURCE }));
  for (let start = 0; start < rows.length; start += BATCH) {
    const { error } = await (db as Db).from("fx_rates").upsert(rows.slice(start, start + BATCH), { onConflict: "workspace_id,from_currency,to_currency,rate_date", ignoreDuplicates: true });
    if (error) throw error;
  }
  return { added: rows.length };
}
