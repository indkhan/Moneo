import { z } from "zod";
import { defaultInsightPreferences, insightPreferencesSchema } from "@/lib/finance/insights";
import { formatInputAmount } from "@/lib/finance/format";
import { settingsSchema } from "@/lib/settings";
import { listTool, writeTool, type McpArea, type McpContext } from "@/lib/mcp/run";
import { amount, changed, currency, done, given, minor, money, noInput } from "@/lib/mcp/run";

const { timezone, locale, summary_cadence, summary_time, muted_insight_types } = settingsSchema.shape;
const changes = z.object({
  display_currency: currency.optional().describe("The currency totals are shown in"),
  timezone: timezone.unwrap().optional().describe("Such as Europe/Berlin"), locale: locale.unwrap().optional().describe("How dates and amounts are written, such as en-GB"),
  summary_cadence: summary_cadence.unwrap().optional(), summary_time: summary_time.unwrap().optional().describe("HH:MM"), muted_insight_types: muted_insight_types.unwrap().optional().describe("Kinds of findings Today never shows. Replaces the list"),
  insights: z.object({ important_only: z.boolean(), minimum_change: amount.describe("Smallest spending change worth showing"), minimum_change_currency: currency, upcoming_days: z.number().int().min(1).max(30), max_items: z.number().int().min(1).max(20) }).partial().strict().optional().describe("Which findings Today shows"),
}).strict();

async function insightsOf({ supabase, workspace }: McpContext) {
  const saved = await supabase.from("insight_preferences").select("important_only, minimum_change_minor::text, currency_code, upcoming_days, max_items").eq("workspace_id", workspace.id).maybeSingle();
  done(saved);
  return insightPreferencesSchema.parse(saved.data ?? defaultInsightPreferences(workspace.display_currency));
}
const NAMES: Record<keyof z.infer<typeof changes>, string> = { display_currency: "currency", timezone: "time zone", locale: "language and formats", summary_cadence: "summary", summary_time: "summary time", muted_insight_types: "muted findings", insights: "findings" };

export const settings: McpArea = {
  settings_read: listTool({ description: "The preferences settings_change can change: currency, time zone, formats, summaries and findings", input: noInput, scopes: [],
    run: async (_input, context) => {
      const { settings: saved, workspace } = context, { minimum_change_minor, currency_code, ...insights } = await insightsOf(context);
      return { display_currency: workspace.display_currency, timezone: saved.timezone, locale: saved.locale, summary_cadence: saved.summary_cadence, summary_time: saved.summary_time, muted_insight_types: saved.muted_insight_types,
        insights: { ...insights, minimum_change_minor, minimum_change_currency: currency_code } };
    } }),
  settings_change: writeTool({ description: "Change preferences from settings_read. Data sharing, AI models, keys and connections are only for the owner; for the look use customize_change", input: changes, scopes: [],
    plan: async (input, context) => {
      const { supabase, workspace, settings: saved } = context, { display_currency: shown, insights, ...preferences } = changed(input);
      const before = await insightsOf(context), code = insights?.minimum_change_currency ?? before.currency_code;
      if (shown) minor("0", shown);
      if (insights?.minimum_change_currency && !insights.minimum_change) throw new Error("Give minimum_change in that currency too");
      const relevance = insights && insightPreferencesSchema.parse({ ...before, ...given({ important_only: insights.important_only, upcoming_days: insights.upcoming_days, max_items: insights.max_items }), currency_code: code,
        ...(insights.minimum_change ? { minimum_change_minor: minor(insights.minimum_change, code).toString() } : {}) });
      return { title: `Change ${Object.keys(changed(input)).map(key => NAMES[key as keyof typeof NAMES]).join(", ")}`, href: "/settings",
        detail: [shown, preferences.timezone, preferences.locale, relevance && insights?.minimum_change && `Spending changes from ${money(context, relevance.minimum_change_minor, code)}`].filter(Boolean).join(" · "),
        run: async () => {
          if (shown || Object.keys(preferences).length) done(await supabase.rpc("save_workspace_preferences", { p_workspace_id: workspace.id, p_display_currency: shown ?? workspace.display_currency, p_preferences: settingsSchema.parse({ ...saved, ...preferences }) }));
          if (relevance) done(await supabase.from("insight_preferences").upsert({ workspace_id: workspace.id, ...relevance, updated_at: new Date().toISOString() }));
          const earlier = { ...(shown ? { display_currency: workspace.display_currency } : {}), ...Object.fromEntries(Object.keys(preferences).map(key => [key, saved[key as keyof typeof preferences]])),
            ...(relevance ? { insights: { important_only: before.important_only, upcoming_days: before.upcoming_days, max_items: before.max_items, minimum_change: formatInputAmount(before.minimum_change_minor, before.currency_code), minimum_change_currency: before.currency_code } } : {}) };
          return { undo: [{ tool: "settings_change", input: earlier }] };
        } };
    } }),
};
