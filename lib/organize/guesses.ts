import { checked, type Db } from "@/lib/database";

type Guess = { category?: string | null; meaning?: string | null };
export type Guesses = Record<string, Guess>;

export async function loadGuesses(db: Db, workspaceId: string): Promise<Guesses> {
  const runs = checked(await db.from("agent_runs").select("guesses").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(2)) as { guesses: Guesses }[];
  return { ...runs[1]?.guesses, ...runs[0]?.guesses };
}
