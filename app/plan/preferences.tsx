import { SlidersHorizontal } from "lucide-react";
import { SourceCoverageDetails } from "@/app/source-coverage";
import { CurrencySelect } from "@/components/currency-select";
import { control, fieldLabel, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { Drawer } from "@/components/ui/drawer";
import { iconButton } from "@/components/ui/inspector";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import type { ForecastPreferences } from "@/lib/finance/calculations";
import { formatInputAmount } from "@/lib/finance/format";
import type { SourceCoverage } from "@/lib/finance/source-coverage";
import { HistoryList } from "./history";
import { saveForecastPreferencesSafely, undoForecastPreferencesSafely } from "./preference-actions";
import { bpsToPercent } from "./ui";

export async function ForecastPreferenceEditor({ preferences, version, accounts, today, coverage }: { preferences: ForecastPreferences; version: number; accounts: { id: string; name: string; type: string }[]; today: string; coverage: SourceCoverage }) {
  const { supabase, workspace } = await requireWorkspace();
  const { data: events, error } = await supabase.from("forecast_preference_events").select("id, after, undo_of, undone_at, created_at").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  const { money } = displayFormat(workspace.locale);
  const summary = (value: ForecastPreferences) => [`${money(value.safety_buffer_minor, value.currency_code)} buffer`, `±${bpsToPercent(value.uncertainty_bps)}%`, value.daily_spending_minor !== "0" && `${money(value.daily_spending_minor, value.currency_code)} a day`].filter(Boolean).join(" · ");
  return <Drawer trigger={<SlidersHorizontal className="size-4.5" aria-hidden="true" />} triggerLabel="Forecast settings" triggerClassName={iconButton} title="Forecast settings" hash="forecast-preferences">
    <SafeForm key={version} action={saveForecastPreferencesSafely} className="grid grid-cols-2 gap-x-3 gap-y-4"><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} />
      <label className={fieldLabel}>Always keep back<input name="buffer" required inputMode="decimal" aria-label="Safety buffer" defaultValue={formatInputAmount(preferences.safety_buffer_minor, preferences.currency_code)} className={control} /></label>
      <label className={fieldLabel}>Currency<CurrencySelect name="currency" label="Currency" defaultValue={preferences.currency_code} locale={workspace.locale} /></label>
      <label className={fieldLabel}>Everyday spending per day<input name="dailySpending" required inputMode="decimal" defaultValue={formatInputAmount(preferences.daily_spending_minor, preferences.currency_code)} className={control} /></label>
      <label className={fieldLabel}>From<select name="spendingAccountId" aria-label="Account for everyday spending" defaultValue={preferences.spending_account_id ?? ""} className={control}><option value="">No account</option>{accounts.filter(account => ["checking", "savings", "cash", "wallet"].includes(account.type)).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
      <label className={fieldLabel}>Starting<input name="spendingStartsOn" type="date" defaultValue={preferences.spending_starts_on ?? today} className={control} /></label>
      <label className={fieldLabel}>Uncertainty in estimates (%)<input name="uncertaintyPercent" required inputMode="decimal" pattern="\d{1,3}(\.\d{1,2})?" defaultValue={bpsToPercent(preferences.uncertainty_bps)} className={control} /></label>
      <button className={`${primaryButton} col-span-2 mt-2`}>Save</button>
    </SafeForm>
    <div className="mt-8 space-y-3"><SourceCoverageDetails coverage={coverage} locale={workspace.locale} />
      <HistoryList undo={undoForecastPreferencesSafely} events={events.map(event => ({ id: event.id, title: summary(event.after as ForecastPreferences), at: event.created_at, state: event.undo_of ? "Restored" : event.undone_at ? "Undone" : undefined, version: event.undo_of || event.undone_at ? undefined : version }))} /></div>
  </Drawer>;
}
