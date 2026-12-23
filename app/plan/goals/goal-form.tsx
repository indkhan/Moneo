import { CurrencySelect } from "@/components/currency-select";
import { control, fieldLabel, outlineButton, primaryButton, textarea } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { formatInputAmount } from "@/lib/finance/format";
import { createGoalSafely, setAllocationSafely, updateGoalPlanSafely } from "../actions";

export type Goal = { id: string; version: number; name: string; target_minor: string; currency_code: string; target_date: string | null; priority: number; status: string; notes: string | null; planned_monthly_minor: string; contribution_starts_on: string | null; recorded_saved_minor: string | null; saved_as_of: string | null };

export function NewGoal({ currency, locale }: { currency: string; locale: string }) {
  return <SafeForm action={createGoalSafely} className="grid grid-cols-2 gap-x-3 gap-y-4"><input type="hidden" name="requestId" value={crypto.randomUUID()} />
    <label className={`${fieldLabel} col-span-2`}>Name<input name="name" required autoFocus maxLength={120} placeholder="Japan" className={control} /></label>
    <label className={fieldLabel}>Target<input name="target" required inputMode="decimal" placeholder="2000" className={control} /></label><label className={fieldLabel}>Currency<CurrencySelect name="currency" label="Currency" defaultValue={currency} locale={locale} /></label>
    <label className={`${fieldLabel} col-span-2`}>By<input name="targetDate" type="date" className={control} /></label>
    <button className={`${primaryButton} col-span-2 mt-2`}>Add goal</button></SafeForm>;
}

export function GoalForm({ goal, today }: { goal: Goal; today: string }) {
  const amount = (minor: string) => formatInputAmount(minor, goal.currency_code);
  return <SafeForm key={goal.version} action={updateGoalPlanSafely} className="grid grid-cols-2 gap-x-3 gap-y-4">
    <input type="hidden" name="goalId" value={goal.id} /><input type="hidden" name="version" value={goal.version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} />
    <label className={`${fieldLabel} col-span-2`}>Name<input name="name" required maxLength={120} defaultValue={goal.name} className={control} /></label>
    <label className={fieldLabel}>Target ({goal.currency_code})<input name="target" required inputMode="decimal" defaultValue={amount(goal.target_minor)} className={control} /></label>
    <label className={fieldLabel}>By<input name="targetDate" type="date" defaultValue={goal.target_date ?? ""} className={control} /></label>
    <label className={fieldLabel}>Saved so far<input name="saved" inputMode="decimal" defaultValue={goal.recorded_saved_minor === null ? "" : amount(goal.recorded_saved_minor)} placeholder="0.00" className={control} /></label>
    <label className={fieldLabel}>Counted on<input name="savedAsOf" type="date" max={today} defaultValue={goal.saved_as_of ?? ""} className={control} /></label>
    <label className={fieldLabel}>Put in per month<input name="monthly" required inputMode="decimal" defaultValue={amount(goal.planned_monthly_minor)} className={control} /></label>
    <label className={fieldLabel}>Starting<input name="startsOn" type="date" defaultValue={goal.contribution_starts_on ?? ""} className={control} /></label>
    <label className={fieldLabel}>Status<select name="status" defaultValue={goal.status} className={control}><option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option><option value="archived">Archived</option></select></label>
    <label className={fieldLabel}>Order<input name="priority" type="number" min={0} max={100} required defaultValue={goal.priority} className={control} /></label>
    <label className={`${fieldLabel} col-span-2`}>Note<textarea name="notes" maxLength={1000} rows={2} defaultValue={goal.notes ?? ""} className={textarea} /></label>
    <button className={`${primaryButton} col-span-2 mt-2`}>Save</button>
  </SafeForm>;
}

export type Allocation = { id: string; goal_id: string; account_id: string; amount_minor: string; version: number };

export function SetAside({ goal, accounts, allocations }: { goal: Goal; accounts: { id: string; name: string; currency_code: string }[]; allocations: Allocation[] }) {
  return <div className="space-y-3">{accounts.map(account => {
    const existing = allocations.find(item => item.account_id === account.id);
    return <SafeForm key={`${account.id}:${existing?.version ?? 0}`} action={setAllocationSafely} className="grid grid-cols-[1fr_9rem_auto] items-center gap-3 text-sm">
      <input type="hidden" name="goalId" value={goal.id} /><input type="hidden" name="accountId" value={account.id} /><input type="hidden" name="version" value={existing?.version ?? 0} /><input type="hidden" name="requestId" value={crypto.randomUUID()} />
      <span className="truncate">{account.name}{account.currency_code !== goal.currency_code && <span className="text-muted-foreground"> {account.currency_code}</span>}</span><input name="amount" required inputMode="decimal" aria-label={`Set aside in ${account.name} (${account.currency_code})`} defaultValue={formatInputAmount(existing?.amount_minor ?? "0", account.currency_code)} className={`${control} text-right`} /><button className={outlineButton}>Set</button>
    </SafeForm>;
  })}</div>;
}
