import { z } from "zod";

const currency = z.string().regex(/^[A-Z]{3}$/);
export const payloadSchemas = {
  budget: z.object({ categoryId: z.uuid(), currencyCode: currency, limitMinor: z.string().regex(/^[1-9]\d{0,17}$/) }).strict(),
  finding: z.object({ severity: z.enum(["high", "medium", "low"]), transactionIds: z.array(z.uuid()).max(50) }).strict(),
};
