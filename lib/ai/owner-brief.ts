import type { ReadonlyDb } from "@/lib/database";
import { recurringCadences } from "@/lib/finance/cadences";
import { formatMoney } from "@/lib/finance/format";
import { loadWealthItems, wealthOverview } from "@/lib/finance/wealth";
import { listSharedExpenseShares } from "@/lib/finance/shared-expenses";
import type { AiDataScope } from "@/lib/settings";

type Context = { supabase: ReadonlyDb; workspace: { id: string; locale: string }; settings: { ai_data_scopes: AiDataScope[] } };

export async function ownerBrief({ supabase, workspace, settings }: Context) {
  const allowed = (scope: AiDataScope) => settings.ai_data_scopes.includes(scope);
  const money = (minor: string, currency: string) => formatMoney(minor, currency, workspace.locale);
  const name = (value: string) => JSON.stringify(value.replace(/\s+/g, " ").trim().slice(0, 80));
  const scopes: AiDataScope[] = [];
  const [accounts, people, recurring] = await Promise.all([
    allowed("accounts") ? supabase.from("accounts").select("name, type, currency_code").eq("workspace_id", workspace.id)
      .is("archived_at", null).order("name").limit(50).then(({ data, error }) => {
        if (error) throw error;
        scopes.push("accounts");
        return (data ?? []).map(row => `${name(row.name)} (${row.type}, ${row.currency_code})`);
      }) : null,
    allowed("planning") ? Promise.all([loadWealthItems(supabase, workspace.id), allowed("transactions") ? listSharedExpenseShares(supabase, workspace.id) : []]).then(([items, shares]) => {
      scopes.push("planning", ...(allowed("transactions") ? ["transactions" as const] : []));
      return wealthOverview(items, shares.map(share => ({ ...share, netMinor: share.openMinor }))).people.slice(0, 50)
        .map(person => `${name(person.person)}: ${person.direction === "they_owe_you" ? "owes you" : "you owe"} ${person.amountFormatted}`);
    }) : null,
    allowed("planning") && allowed("transactions") ? supabase.from("financial_assumptions").select("name, amount_minor::text, currency_code, cadence")
      .eq("workspace_id", workspace.id).eq("confirmed", true).eq("enabled", true).is("removed_at", null).in("cadence", recurringCadences)
      .order("name").limit(30).then(({ data, error }) => {
        if (error) throw error;
        scopes.push("planning", "transactions");
        return ((data ?? []) as { name: string; amount_minor: string; currency_code: string; cadence: string }[])
          .map(row => `${name(row.name)}: ${money(row.amount_minor.replace("-", ""), row.currency_code)} ${row.amount_minor.startsWith("-") ? "out" : "in"}, ${row.cadence}`);
      }) : null,
  ]);
  const section = (title: string, lines: string[] | null) => lines === null ? [] : [`${title}: ${lines.length ? lines.join("; ") : "none"}`];
  const text = [...section("Accounts", accounts), ...section("People who owe or are owed", people), ...section("Recurring payments", recurring)].join("\n");
  return { text, scopes: [...new Set(scopes)] };
}
