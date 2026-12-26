import type { ReadonlyDb } from "@/lib/database";
import type { WorkspaceSettings } from "@/lib/workspace-settings";

export type FinanceContext = {
  supabase: ReadonlyDb;
  workspace: { id: string; display_currency: string; timezone: string };
  settings: Pick<WorkspaceSettings, "timezone" | "ai_data_scopes">;
};
