import { describe, expect, it } from "vitest";
import { firstRun } from "./service-db";

const empty = { ai: false, aiSkipped: false, money: false };

describe("firstRun", () => {
  it("asks for AI and money in an empty workspace, and keeps Customize off", () =>
    expect(firstRun(empty)).toEqual({ show: true, ai: "todo", money: false, canCustomize: false }));

  it("keeps asking for money after AI is skipped", () =>
    expect(firstRun({ ...empty, aiSkipped: true })).toEqual({ show: true, ai: "skipped", money: false, canCustomize: false }));

  it("hides once there is money and AI was decided, because sorting starts by itself", () => {
    expect(firstRun({ ...empty, ai: true, money: true })).toMatchObject({ show: false, ai: "on", canCustomize: true });
    expect(firstRun({ ...empty, aiSkipped: true, money: true }).show).toBe(false);
  });
});
