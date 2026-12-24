import { expect, it } from "vitest";
import { findingDecisionSchema, decisionBlock, openFindingIds } from "@/lib/ai/findings";

const id = "00000000-0000-4000-8000-000000000001";

it("writes a decision block the card can parse back", () => {
  const block = decisionBlock([id], "accept");
  expect(block.startsWith("```moneo-decision\n")).toBe(true);
  expect(findingDecisionSchema.parse(JSON.parse(block.split("\n")[1]))).toEqual({ ids: [id], decision: "accept" });
});

it("keeps only owned, open findings", async () => {
  const filters: unknown[][] = [];
  const query: Record<string, unknown> = {};
  for (const name of ["select", "eq", "in", "not"]) query[name] = (...args: unknown[]) => { filters.push([name, ...args]); return query; };
  query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [{ id }], error: null }).then(resolve);
  expect(await openFindingIds({ from: () => query } as never, "w", [id])).toEqual([id]);
  expect(filters).toEqual(expect.arrayContaining([["eq", "workspace_id", "w"], ["in", "kind", ["finding", "budget"]], ["in", "status", ["proposed", "failed"]]]));
});
