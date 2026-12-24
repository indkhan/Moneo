import { expect, it } from "vitest";
import { testSession, testSessionUser } from "./test-session";

it("accepts only a session signed with this server's secret, for the user it names", () => {
  const session = testSession("user-1", "secret");
  expect(testSessionUser(session, "secret")).toBe("user-1");
  expect(testSessionUser(session, "another-secret")).toBeNull();
  expect(testSessionUser(session, undefined)).toBeNull();
  expect(testSessionUser(session.replace("user-1", "user-2"), "secret")).toBeNull();
  expect(testSessionUser(undefined, "secret")).toBeNull();
  expect(testSessionUser("user-1", "secret")).toBeNull();
});
