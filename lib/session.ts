import "server-only";
import { cookies, headers } from "next/headers";
import { systemSql } from "@/lib/db/engine";
import { cronSecret, databaseUrl, ownerEmail } from "@/lib/env";
import { TEST_HEADER, TEST_SESSION_COOKIE, testSessionUser } from "@/lib/test-session";

let owner: { email: string; id: string } | undefined;
async function ownerId(): Promise<string | null> {
  const email = ownerEmail(), url = databaseUrl();
  if (!email || !url) return null;
  if (owner?.email === email) return owner.id;
  const [row] = await systemSql(url)<{ id: string }[]>`select id from auth.users where email = ${email}`;
  if (row) owner = { email, id: row.id };
  return row?.id ?? null;
}

export async function currentUserId(): Promise<string | null> {
  const [jar, sent] = await Promise.all([cookies(), headers()]);
  const session = jar.get(TEST_SESSION_COOKIE)?.value;
  if (session || sent.has(TEST_HEADER)) return testSessionUser(session, cronSecret());
  return ownerId();
}
