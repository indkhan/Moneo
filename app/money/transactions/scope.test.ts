import { expect, it } from "vitest";
import { scopeLedger } from "./filters";

type Chain = Record<"eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "ilike" | "is" | "contains", (column: string, value: never) => Chain> & { or: (filters: string) => Chain };

const recorder = () => {
  const calls: string[] = [];
  const q = {} as Chain;
  for (const name of ["eq", "neq", "gt", "gte", "lt", "lte", "ilike", "is", "contains"] as const) q[name] = (column: string, value: unknown) => { calls.push(`${name}:${column}:${value}`); return q; };
  q.or = filters => { calls.push(`or:${filters}`); return q; };
  return { q, calls };
};

it("leaves transfers between own accounts out of money in and money out", () => {
  const outflow = recorder();
  scopeLedger(outflow.q, { direction: "outflow" } as never);
  expect(outflow.calls).toEqual(["neq:kind:transfer", "lt:amount_minor:0"]);
  const transfers = recorder();
  scopeLedger(transfers.q, { direction: "outflow", kind: "transfer" } as never);
  expect(transfers.calls).toEqual(["or:kind.eq.transfer", "lt:amount_minor:0"]);
});

it("finds money back whether the bank or Moneo recognised it", () => {
  const back = recorder();
  scopeLedger(back.q, { kind: "refund" } as never);
  expect(back.calls).toEqual(["or:kind.eq.refund,and(kind.eq.ordinary,meaning.eq.back)"]);
});
