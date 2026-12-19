import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { calendarDate } from "@/lib/finance/calendar";
import { formatMoney } from "@/lib/finance/format";
import { minorDigits } from "@/lib/finance/fx";
import { iouCreateSchema } from "@/lib/finance/iou";
import { wealthAmount } from "@/lib/finance/wealth";

type Context = { supabase: SupabaseClient; workspace: { id: string; timezone: string; locale: string }; chatRequestId?: string };

export const iouInputSchema = z.object({ direction: z.enum(["lent", "borrowed"]).describe("lent: the user gave money to the person; borrowed: the user received money from the person"),
  person: z.string().trim().min(1).max(100), amount: z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/).describe("Positive decimal amount, e.g. 500 or 12.50"),
  currency: z.string().regex(/^[A-Z]{3}$/), date: z.iso.date().optional().describe("When the money changed hands; defaults to today") }).strict();

const sentence = (direction: "lent" | "borrowed", person: string, amount: string) => direction === "lent" ? `${person} owes you ${amount}` : `You owe ${person} ${amount}`;

const firstName = (person: string) => person.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase().split(/\s+/)[0];

export async function proposeIou({ supabase, workspace, chatRequestId }: Context, input: z.infer<typeof iouInputSchema>, earlier: string[] = []) {
  minorDigits(input.currency);
  const today = calendarDate(new Date(), workspace.timezone);
  const payload = iouCreateSchema.parse({ direction: input.direction, person: input.person, currencyCode: input.currency, date: input.date ?? today,
    amountMinor: wealthAmount(input.amount, input.currency).toString() });
  if (payload.date > today) throw new Error("The date cannot be in the future");
  const formatted = formatMoney(payload.amountMinor, payload.currencyCode, workspace.locale);
  const { data, error } = await supabase.from("agent_proposals").insert({ workspace_id: workspace.id, agent: "chat", kind: "iou_create", ...(chatRequestId ? { chat_request_id: chatRequestId } : {}),  conflict_key: `iou_create:${crypto.randomUUID()}`,
    title: sentence(payload.direction, payload.person, formatted), detail: `${payload.direction === "lent" ? "Lent" : "Borrowed"} on ${payload.date}. Added to Wealth and net worth once you accept.`,
    payload, confidence: 100 }).select("id").single();
  if (error) throw new Error(error.message);
  let replaced = 0;
  if (earlier.length) {
    const open = await supabase.from("agent_proposals").select("id, payload").eq("workspace_id", workspace.id).is("run_id", null).eq("kind", "iou_create")
      .in("status", ["proposed", "failed"]).in("id", earlier);
    if (open.error) throw new Error(open.error.message);
    const same = (open.data ?? []).filter(row => row.payload?.direction === payload.direction && firstName(String(row.payload?.person ?? "")) === firstName(payload.person)).map(row => row.id as string);
    if (same.length) {
      const dismissed = await supabase.from("agent_proposals").update({ status: "rejected", decided_at: new Date().toISOString() }).eq("workspace_id", workspace.id).in("id", same).in("status", ["proposed", "failed"]);
      if (dismissed.error) throw new Error(dismissed.error.message);
      replaced = same.length;
    }
  }
  return { proposalId: data.id as string, title: sentence(payload.direction, payload.person, formatted), replaced };
}

export async function openIouProposals(supabase: SupabaseClient, workspaceId: string) {
  const { data, error } = await supabase.from("agent_proposals").select("id, kind, title, detail, evidence").eq("workspace_id", workspaceId).is("run_id", null)
    .eq("kind", "iou_create").in("status", ["proposed", "failed"]).order("created_at").limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; kind: "iou_create"; title: string; detail: string; evidence: { transactions?: { id: string }[] } }[];
}
