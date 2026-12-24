import { expect, it } from "vitest";
import { appIdFromKeyFile } from "./bank-credentials";

it("reads the App ID from the key file's name, even when the browser renamed a second download", () => {
  const id = "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b";
  expect(appIdFromKeyFile(`${id}.pem`)).toBe(id);
  expect(appIdFromKeyFile(`${id.toUpperCase()} (1).pem`)).toBe(id);
  expect(appIdFromKeyFile("private.pem")).toBe("");
});
