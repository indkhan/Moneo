import { expect, it } from "vitest";
import { choosePart, homeCustom } from "./widget-custom";

it("drops pins and hides for parts the published version no longer has, and customizations of widgets no longer on Home", () => {
  const custom = {
    "card:a": { parts: { chart: "pin", old: "hide" }, accent: "blue" },
    "card:b": { parts: { gone: "hide" } },
    "card:c": { parts: { later: "pin" } },
    "card:d": { chart: "bar" },
  } as const;
  expect(homeCustom(custom, ["card:a", "card:b", "card:c"], { "card:a": ["chart", "rows"], "card:b": ["figure"] })).toEqual({
    "card:a": { parts: { chart: "pin" }, accent: "blue" },
    "card:c": { parts: { later: "pin" } },
  });
  expect(choosePart({ parts: { chart: "pin" } }, "chart", null)).toBeUndefined();
});
