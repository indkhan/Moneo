"use server";

import { safely, type SafeState } from "@/lib/safe-action";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { calendarDate } from "@/lib/finance/calendar";
import { settleInCash } from "@/lib/finance/cash-payback";
import { parseManualAmount } from "@/lib/finance/format";
import { decideSharedPayback, setExpensePersonAccount, undoSharedPayback } from "@/lib/finance/shared-expenses";
import { refreshPaybacksAfterPersonChange } from "@/lib/organize/shared-payback-review";
import { checkedIban } from "@/lib/iban";
import type { SharedPaybackDecision } from "@/lib/finance/shared-expense-types";

const version = z.coerce.number().int().min(0).max(2147483647);
const optionalPerson = (value: FormDataEntryValue | null) => value ? z.uuid().parse(value) : undefined;
const positive = z.string().regex(/^\d{1,19}$/).refine(value => BigInt(value) > 0n && BigInt(value) <= 9223372036854775807n, "Enter an amount above zero");
const shares = z.array(z.object({
  shareId: z.uuid(),
  transactionVersion: version,
  amountMinor: positive,
  shareMinor: positive.optional(),
}).strict()).max(50);
const loans = z.array(z.object({ itemId: z.uuid(), amountMinor: positive }).strict()).max(50);

export async function decidePayback(form: FormData) {
  const { supabase } = await requireWorkspace();
  const base = {
    paymentId: z.uuid().parse(form.get("paymentId")),
    paymentVersion: version.parse(form.get("paymentVersion")),
    requestId: z.uuid().parse(form.get("requestId")),
  };
  const kind = z.enum(["confirm", "unrelated"]).parse(form.get("kind"));
  const decision: SharedPaybackDecision = kind === "confirm"
    ? { ...base, kind, shares: shares.parse(JSON.parse(z.string().max(20000).parse(form.get("shares")))),
        loans: loans.parse(JSON.parse(z.string().max(20000).parse(form.get("loans") ?? "[]"))),
        payerPersonId: optionalPerson(form.get("payerPersonId")), rememberSenderAs: optionalPerson(form.get("rememberSenderAs")) }
    : { ...base, kind };
  await decideSharedPayback(supabase, decision);
  revalidatePath("/", "layout");
}

export async function undoPaybackAllocation(form: FormData) {
  const { supabase } = await requireWorkspace();
  await undoSharedPayback(
    supabase,
    z.uuid().parse(form.get("allocationId")),
    version.parse(form.get("paymentVersion")),
    z.uuid().parse(form.get("requestId")),
  );
  revalidatePath("/", "layout");
}

export async function undoLoanRepayment(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_wealth_event", { p_event_id: z.uuid().parse(form.get("eventId")), p_expected_version: version.parse(form.get("loanVersion")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
}

export async function paidInCash(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const currencyCode = z.string().regex(/^[A-Z]{3}$/).parse(form.get("currency")), typed = parseManualAmount(z.string().max(30).parse(form.get("amount")), currencyCode);
  if (typed <= 0n) throw new Error("Enter an amount above zero");
  await settleInCash(supabase, workspace.id, { personId: z.uuid().parse(form.get("personId")), currencyCode, amountMinor: form.get("direction") === "sent" ? -typed : typed, today: calendarDate(new Date(), workspace.timezone),
    accountId: form.get("accountId") ? z.uuid().parse(form.get("accountId")) : null, requestId: z.uuid().parse(form.get("requestId")) });
  revalidatePath("/", "layout");
}

export async function savePayee(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const payee_iban = checkedIban(z.string().max(60).parse(form.get("iban")));
  if (!payee_iban) throw new Error("Check the IBAN");
  const { error } = await supabase.from("workspace_settings").update({ payee_name: z.string().trim().min(1, "Enter your name").max(70).parse(form.get("name")), payee_iban }).eq("workspace_id", workspace.id);
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
}

export async function addPersonAccount(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const personId = z.uuid().parse(form.get("personId"));
  await setExpensePersonAccount(supabase, personId, z.string().max(60).parse(form.get("iban")));
  await refreshPaybacksAfterPersonChange(workspace.id, personId);
  revalidatePath("/", "layout");
}

export async function forgetPersonAccount(form: FormData) {
  const { supabase } = await requireWorkspace();
  await setExpensePersonAccount(supabase, z.uuid().parse(form.get("personId")), null);
  revalidatePath("/", "layout");
}

export async function paidInCashSafely(_state: SafeState, form: FormData) { return safely(form, paidInCash); }
export async function savePayeeSafely(_state: SafeState, form: FormData) { return safely(form, savePayee); }
export async function forgetPersonAccountSafely(_state: SafeState, form: FormData) { return safely(form, forgetPersonAccount); }
export async function addPersonAccountSafely(_state: SafeState, form: FormData) { return safely(form, addPersonAccount); }
export async function undoLoanRepaymentSafely(_state: SafeState, form: FormData) { return safely(form, undoLoanRepayment); }
export async function decidePaybackSafely(_state: SafeState, form: FormData) { return safely(form, decidePayback); }
export async function undoPaybackAllocationSafely(_state: SafeState, form: FormData) { return safely(form, undoPaybackAllocation); }
