import "server-only";
import { cookies, headers } from "next/headers";
import { systemSql } from "@/lib/db/engine";
import { cronSecret, databaseUrl, ownerEmail, ownerIdEnv } from "@/lib/env";
import { TEST_HEADER, TEST_SESSION_COOKIE, testSessionUser } from "@/lib/test-session";

let owner: { email: string; id: string } | undefined;
let ownerPending: { email: string; promise: Promise<string | null> } | undefined;

async function ownerId(): Promise<string | null> {
  const email = ownerEmail(), url = databaseUrl();
  if (!email || !url) return null;
  const knownId = ownerIdEnv();
  if (knownId) return knownId;
  if (owner?.email === email) return owner.id;
  if (ownerPending?.email === email) return ownerPending.promise;
  const promise = systemSql(url)<{ id: string }[]>`select id from auth.users where email = ${email}`
    .then(([row]) => {
      if (row) owner = { email, id: row.id };
      return row?.id ?? null;
    })
    .finally(() => { if (ownerPending?.promise === promise) ownerPending = undefined; });
  ownerPending = { email, promise };
  return promise;
}

export async function currentUserId(): Promise<string | null> {
  const [jar, sent] = await Promise.all([cookies(), headers()]);
  const session = jar.get(TEST_SESSION_COOKIE)?.value;
  if (session || sent.has(TEST_HEADER)) return testSessionUser(session, cronSecret());
  return ownerId();
}
