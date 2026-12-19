import { expect, it } from "vitest";
import { checkedIban } from "./iban";

it("accepts a typed IBAN only when its check digits hold", () => {
  expect(checkedIban("de89 3704 0044 0532 0130 00")).toBe("DE89370400440532013000");
  expect(checkedIban("DE89 3704 0044 0532 0130 01")).toBeNull();
  expect(checkedIban("DE89")).toBeNull();
});
