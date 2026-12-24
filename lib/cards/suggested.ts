import { z } from "zod";
import { CARD_SMALLEST, HOME_COLUMNS, HOME_ROWS } from "@/lib/home-cells";

export const suggestedCellsSchema = z.object({
  w: z.number().int().min(CARD_SMALLEST.w).max(HOME_COLUMNS).describe(`Columns on Today's ${HOME_COLUMNS}-column grid`),
  h: z.number().int().min(CARD_SMALLEST.h).max(HOME_ROWS).describe("Rows of 56 px"),
}).strict();
const declaredSchema = suggestedCellsSchema.extend({ why: z.string().trim().min(1).max(160) }).strict();
export type Suggested = z.infer<typeof declaredSchema>;

const EXPECTED = `export const suggested = { w: ${CARD_SMALLEST.w}–${HOME_COLUMNS}, h: ${CARD_SMALLEST.h}–${HOME_ROWS}, why: "…" }`;

export function cardSuggestion(value: unknown): { success: true; data: Suggested } | { success: false; error: string } {
  if (value === null) return { success: false, error: `The module must also declare its Today size: ${EXPECTED}` };
  const parsed = declaredSchema.safeParse(value);
  return parsed.success ? parsed : { success: false, error: `suggested must be ${EXPECTED}: ${parsed.error.issues.map(issue => `${issue.path.join(".") || "suggested"} ${issue.message}`).join("; ")}` };
}
