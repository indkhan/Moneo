import { Link2 } from "lucide-react";
import Link from "next/link";
import { Drawer } from "@/components/ui/drawer";
import { quietAction } from "@/components/ui/page";
import type { ReadonlyDb } from "@/lib/database";
import { displayFormat } from "@/lib/display-format";
import { expandSchedule } from "@/lib/finance/model";
import { undoOccurrence } from "./actions";
import { ActionForm } from "./forms";
import { OccurrenceForm } from "./occurrence-form";

type Schedule = { id: string; name: string; version: number; account_id: string | null; amount_minor: string; currency_code: string; cadence: string; starts_on: string; ends_on: string | null; schedule_anchor_on: string | null };

export async function OccurrenceReview({ supabase, workspace, accountNames, schedules }: {
  supabase: ReadonlyDb; workspace: { id: string; locale: string }; accountNames: Map<string, string>; schedules: Schedule[];
}) {
  const [transactions, settlements] = await Promise.all([
    schedules.length ? supabase.from("transactions").select("id, account_id, description, version, posted_on, status, amount_minor::text, currency_code").eq("workspace_id", workspace.id).eq("kind", "ordinary").filter("review_reasons", "eq", "{}").in("status", ["pending", "posted"]).order("posted_on", { ascending: false }).limit(500) : { data: [], error: null },
    supabase.from("recurring_occurrence_settlements").select("id, assumption_id, transaction_id, scheduled_on, completes_occurrence, undone_at, version, receipt").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(500),
  ]);
  if (transactions.error) throw transactions.error;
  if (settlements.error) throw settlements.error;
  if (!schedules.length && !settlements.data.length) return null;
  const { money, date } = displayFormat(workspace.locale), names = new Map(schedules.map(row => [row.id, row.name]));
  const start = new Date(new Date().getTime() - 62 * 86_400_000).toISOString().slice(0, 10);
  const scheduleOptions = schedules.map(row => ({ value: `${row.id}:${row.version}`, accountId: row.account_id, currency: row.currency_code, amountMinor: row.amount_minor, label: `${row.name} · ${money(row.amount_minor, row.currency_code)}`,
    dates: [...new Set(expandSchedule({ ...row, account_id: row.account_id ?? "unassigned" }, start, 92).map(item => item.date))].slice(0, 12).map(value => ({ value, label: date(value) })) }));
  const transactionOptions = (transactions.data ?? []).map(row => ({ value: `${row.id}:${row.version}`, accountId: row.account_id, currency: row.currency_code, amountMinor: row.amount_minor,
    label: `${date(row.posted_on)} · ${row.description} · ${money(row.amount_minor, row.currency_code)} · ${accountNames.get(row.account_id) ?? "Account"}` }));
  return <Drawer trigger={<><Link2 className="size-3.5" aria-hidden="true" />Match a payment</>} triggerClassName={quietAction} title="Match a payment">
    <OccurrenceForm key={settlements.data.length} schedules={scheduleOptions} transactions={transactionOptions} />
    {settlements.data.length > 0 && <><h3 className="mb-1 mt-9 text-[15px] font-semibold">Matched</h3><ul className="divide-y divide-border">{settlements.data.map(row => <li key={row.id} className="flex min-h-12 items-center gap-3 py-2 text-sm">
      <Link href={`/money/transactions?transaction=${row.transaction_id}`} className="min-w-0 flex-1 truncate hover:underline">{names.get(row.assumption_id) ?? "Bill"} <span className="text-muted-foreground">· {date(row.scheduled_on)}{row.completes_occurrence ? "" : " · part"}{row.undone_at ? " · Undone" : ""}</span></Link>
      {!row.undone_at && <ActionForm action={undoOccurrence} hidden={{ settlementId: row.id, version: String(row.version) }}><button className={quietAction}>Undo</button></ActionForm>}</li>)}</ul></>}
  </Drawer>;
}
