import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { databaseFetch, systemSql, type Identity } from "./engine";
import { filesFetch } from "./files";

const OWN_ADDRESS = "http://moneo.local";

export function inProcessFetch(url: string, filesRoot: string, identity: Identity): typeof fetch {
  const query = databaseFetch(url, identity);
  const files = filesFetch(filesRoot, async workspaceId => {
    if (identity.role === "service_role") return true;
    const [owned] = await systemSql(url)`select 1 from public.workspaces where id::text = ${workspaceId} and owner_id = ${identity.userId}`;
    return Boolean(owned);
  });
  return (input, init) => new URL(input instanceof Request ? input.url : String(input)).pathname.startsWith("/storage/") ? files(input, init) : query(input, init);
}

export const clientOver = (transport: typeof fetch) => createClient<Database>(OWN_ADDRESS, "in-process", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: transport } });
