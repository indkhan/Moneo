"use server";

import { safely, type SafeState } from "@/lib/safe-action";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/auth";
import { decimalRatio, holdingValue, wealthAmount } from "@/lib/finance/wealth";
import { minorDigits } from "@/lib/finance/fx";
import { iouCreateSchema, iouRecord } from "@/lib/finance/iou";
import { refreshPaybacksAfterLoanChange } from "@/lib/organize/shared-payback-review";

const version = z.coerce.number().int().min(0).max(2147483646);
const optionalId = (form: FormData, key: string) => form.get(key) ? z.uuid().parse(form.get(key)) : null;

export async function saveWealthItem(form: FormData) {
  const { supabase } = await requireWorkspace();
  const kind = z.enum(["holding", "asset", "debt"]).parse(form.get("kind"));
  const currency = z.string().regex(/^[A-Z]{3}$/, "Choose a currency from the list").parse(form.get("currency")); minorDigits(currency);
  const quantity = kind === "holding" ? z.string().trim().max(43).parse(form.get("quantity")) : null;
  const price = kind === "holding" ? z.string().trim().max(43).parse(form.get("unitPrice")) : null;
  const entered = kind === "holding" ? holdingValue(quantity!, price!, currency) : wealthAmount(z.string().parse(form.get("amount")), currency);
  const amount = kind === "debt" && entered > 0n ? -entered : entered;
  if (kind !== "debt" && amount < 0n) throw new Error("Values cannot be negative. Add money you owe as a debt.");
  const rate = kind === "debt" ? z.string().trim().max(43).parse(form.get("annualRate")) : null;
  if (rate) { const ratio = decimalRatio(rate); if (ratio.numerator > 1000n * ratio.denominator) throw new Error("Annual rate exceeds supported range"); }
  const payment = kind === "debt" ? wealthAmount(z.string().parse(form.get("monthlyPayment")), currency) : null;
  if (payment !== null && payment < 0n) throw new Error("Monthly payment must be nonnegative");
  if (!form.get("linkedAccountId") && form.get("standaloneConfirmed") !== "on") throw new Error("Confirm this value is not already included in an account balance");
  const record = { kind, name: z.string().trim().min(1).max(120).parse(form.get("name")), currency_code: currency, amount_minor: amount.toString(),
    quantity_text: quantity, unit_price_text: price, cost_basis_minor: kind !== "debt" && form.get("costBasis") ? wealthAmount(z.string().parse(form.get("costBasis")), currency).toString() : null,
    as_of: z.iso.date().parse(form.get("asOf")), linked_account_id: optionalId(form, "linkedAccountId"), payment_account_id: kind === "debt" ? optionalId(form, "paymentAccountId") : null,
    annual_rate_text: rate, monthly_payment_minor: payment?.toString() ?? null, next_payment_on: kind === "debt" && form.get("nextPaymentOn") ? z.iso.date().parse(form.get("nextPaymentOn")) : null,
    payment_assumption_id: kind === "debt" ? optionalId(form, "paymentAssumptionId") : null, payment_transaction_id: kind === "debt" ? optionalId(form, "paymentTransactionId") : null };
  const { error } = await supabase.rpc("edit_wealth_item", { p_id: z.uuid().parse(form.get("id")), p_expected_version: version.parse(form.get("version")), p_record: record, p_remove: false, p_request_id: z.uuid().parse(form.get("requestId")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect("/money/wealth");
}

export async function saveLoan(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const id = z.uuid().parse(form.get("id")), expected = version.parse(form.get("version"));
  const currency = z.string().regex(/^[A-Z]{3}$/, "Choose a currency from the list").parse(form.get("currency")); minorDigits(currency);
  const amount = wealthAmount(z.string().parse(form.get("amount")), currency);
  if (amount <= 0n) throw new Error("Enter an amount above zero");
  const loan = iouRecord(iouCreateSchema.parse({ direction: form.get("direction"), person: form.get("person"), currencyCode: currency, amountMinor: amount.toString(), date: form.get("date") }));
  let terms = {};
  if (expected > 0) {
    const { data, error } = await supabase.from("wealth_items").select("cost_basis_minor::text, payment_account_id, annual_rate_text, monthly_payment_minor::text, next_payment_on, payment_assumption_id, payment_transaction_id")
      .eq("workspace_id", workspace.id).eq("id", id).single();
    if (error) throw new Error(error.message);
    terms = data;
  }
  const { error } = await supabase.rpc("edit_wealth_item", { p_id: id, p_expected_version: expected, p_record: { ...loan, ...terms }, p_remove: false, p_request_id: z.uuid().parse(form.get("requestId")) });
  if (error) throw new Error(error.message);
  await refreshPaybacksAfterLoanChange(supabase, workspace.id, id);
  revalidatePath("/", "layout");
}

export async function removeWealthItem(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("edit_wealth_item", { p_id: z.uuid().parse(form.get("id")), p_expected_version: version.parse(form.get("version")), p_record: {}, p_remove: true, p_request_id: z.uuid().parse(form.get("requestId")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect("/money/wealth?removed=1#wealth-history");
}

export async function undoWealthEvent(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_wealth_event", { p_event_id: z.uuid().parse(form.get("eventId")), p_expected_version: version.parse(form.get("version")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect("/money/wealth");
}

export async function keepRepayment(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("confirm_iou_repayment", { p_repayment_id: z.uuid().parse(form.get("repaymentId")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
}

export async function saveLoanSafely(_state: SafeState, form: FormData) { return safely(form, saveLoan); }
export async function keepRepaymentSafely(_state: SafeState, form: FormData) { return safely(form, keepRepayment); }
export async function saveWealthItemSafely(_state: SafeState, form: FormData) { return safely(form, saveWealthItem); }
export async function removeWealthItemSafely(_state: SafeState, form: FormData) { return safely(form, removeWealthItem); }
export async function undoWealthEventSafely(_state: SafeState, form: FormData) { return safely(form, undoWealthEvent); }
