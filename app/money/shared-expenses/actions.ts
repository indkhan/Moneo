"use server";

import { safely, type SafeState } from "@/lib/safe-action";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { decideSharedPayback, setExpensePersonAccount, undoSharedPayback } from "@/lib/finance/shared-expenses";
import type { SharedPaybackDecision } from "@/lib/finance/shared-expense-types";

const version = z.coerce.number().int().min(0).max(2147483647);
const optionalPerson = (value: FormDataEntryValue | null) => value ? z.uuid().parse(value) : undefined;
const shares = z.array(z.object({
  shareId: z.uuid(),
  transactionVersion: version,
  amountMinor: z.string().regex(/^\d{1,19}$/).refine(value => BigInt(value) > 0n && BigInt(value) <= 9223372036854775807n, "Enter an amount above zero"),
}).strict()).min(1).max(50);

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

export async function forgetPersonAccount(form: FormData) {
  const { supabase } = await requireWorkspace();
  await setExpensePersonAccount(supabase, z.uuid().parse(form.get("personId")), null);
  revalidatePath("/", "layout");
}

export async function forgetPersonAccountSafely(_state: SafeState, form: FormData) { return safely(form, forgetPersonAccount); }
export async function decidePaybackSafely(_state: SafeState, form: FormData) { return safely(form, decidePayback); }
export async function undoPaybackAllocationSafely(_state: SafeState, form: FormData) { return safely(form, undoPaybackAllocation); }
