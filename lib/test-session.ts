import { createHmac, timingSafeEqual } from "node:crypto";

export const TEST_SESSION_COOKIE = "moneo-test-session";
export const TEST_HEADER = "x-moneo-test";

const signature = (userId: string, secret: string) => createHmac("sha256", secret).update(`session:${userId}`).digest("base64url");

export const testSession = (userId: string, secret: string) => `${userId}.${signature(userId, secret)}`;

export function testSessionUser(value: string | undefined, secret: string | undefined): string | null {
  const [userId, given] = value?.split(".") ?? [];
  if (!secret || !userId || !given) return null;
  const expected = Buffer.from(signature(userId, secret)), received = Buffer.from(given);
  return expected.length === received.length && timingSafeEqual(expected, received) ? userId : null;
}
