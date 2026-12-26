import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { PreviewGrid } from "./home-pack";
import type { SupabaseClient } from "@supabase/supabase-js";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const reportedWhereAwaited = () => undefined;
export function awaitedLater<T>(promise: Promise<T>): Promise<T> {
  promise.catch(reportedWhereAwaited);
  return promise;
}

export function niceTicks(low: number, high: number) {
  const span = high - low || Math.abs(high) || 1, raw = span / 3, power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find(factor => factor * power >= raw) ?? 10) * power;
  const ticks: number[] = [];
  for (let tick = Math.ceil(low / step) * step; tick <= high; tick += step) ticks.push(tick);
  return ticks;
}

export type PreviewTheme = "light" | "dark";
export type PreviewCells = { w: number; h: number | "smallest"; grid: PreviewGrid };
export const draftPagePath = (artifactId: string, token: string, theme: PreviewTheme) => `/ai/library/${artifactId}/draft?d=${token}&theme=${theme}`;
export const draftCardPath = (artifactId: string, token: string, { w, h, grid }: PreviewCells, theme: PreviewTheme) =>
  `/ai/library/${artifactId}/draft-card?${new URLSearchParams({ d: token, w: String(w), h: String(h), grid, theme })}`;
export const isDraftCardPreview = (pathname: string) => /^\/ai\/library\/[^/]+\/draft-card$/.test(pathname);

export function serialSave<T>(read: () => T, save: (value: T) => Promise<unknown>) {
  let running: Promise<void> | null = null;
  let again = false;
  async function drain() {
    try {
      do { again = false; await save(read()); } while (again);
    } finally { running = null; }
  }
  return () => {
    if (running) { again = true; return running; }
    running = drain();
    return running;
  };
}

type Connection = { name: string; status: string; last_error: string | null; historyMissing?: boolean; accountsMissing?: boolean; neverSynced?: boolean };
export const LINK_ACCOUNTS = "Link your accounts to your application in Enable Banking, then sign in again.";
export const AGENTIC_INVESTING = "Check that Agentic Investing is on in Scalable under Profile → Security";
export const SCALABLE_RESULTS: Record<string, string> = {
  connected: "Connected.",
  error: `Scalable didn’t connect. ${AGENTIC_INVESTING}, then try again.`,
  invalid: "That sign-in expired. Try again.",
};
export function syncProblems(connections: Connection[]) {
  const active = new Set(connections.filter(row => row.status === "active").map(row => row.name));
  return [...new Set(connections.flatMap(({ name, status, last_error, historyMissing, accountsMissing, neverSynced }) => {
    if (status !== "active") return active.has(name) ? [] : [`${name} needs reconnecting, so its numbers may be old.`];
    if (accountsMissing) return [`${name} sent no accounts. ${LINK_ACCOUNTS}`];
    if (last_error && neverSynced) return [`${name} has not shared your portfolio yet. ${AGENTIC_INVESTING}, then sync again.`];
    if (last_error && historyMissing) return [`${name} hasn't sent its transaction history yet, so its numbers are incomplete. Moneo tries again by itself.`];
    return last_error ? [`${name} could not sync, so its numbers may be old. Moneo tries again by itself.`] : [];
  }))];
}
export async function loadSyncProblems(db: SupabaseClient, workspaceId: string) {
  const live = ["active", "expired", "error"];
  const [banks, scalable] = await Promise.all([
    db.from("bank_connections").select("aspsp_name, status, last_error, accounts:bank_connection_accounts(last_booked_on, last_error)").eq("workspace_id", workspaceId).in("status", live),
    db.from("scalable_connections").select("status, last_error, last_synced_at").eq("workspace_id", workspaceId).in("status", live),
  ]);
  return syncProblems([...(banks.data ?? []).map(({ aspsp_name, accounts, ...row }) =>
    ({ ...row, name: aspsp_name, accountsMissing: !accounts.length, historyMissing: accounts.some(account => account.last_error && !account.last_booked_on) })), ...(scalable.data ?? []).map(({ last_synced_at, ...row }) => ({ ...row, name: "Scalable", neverSynced: !last_synced_at }))]);
}

export const INSIGHT_TYPES = ["spending_changes", "budget_pressure", "unusual_activity", "recurring_changes", "upcoming_obligations",
  "cash_shortfall", "goal_progress", "asset_debt", "data_quality"] as const;

export const AI_DATA_SCOPES = ["accounts", "transactions", "planning", "imports"] as const;
export type AiDataScope = typeof AI_DATA_SCOPES[number];
export const AI_AGENTS = {
  chat: { label: "Chat assistant", model: "gpt-6-luna", claude: "claude-opus-5-5" },
  review: { label: "Financial review", model: "gpt-6-luna", claude: "claude-opus-5-5" },
  agents: { label: "Agent team", model: "gpt-6-luna", claude: "claude-haiku-5-5" },
  imports: { label: "Import mapping", model: "gpt-6-luna", claude: "claude-haiku-5-5" },
  organize: { label: "Organization suggestions", model: "gpt-6-luna", claude: "claude-haiku-5-5" },
  artifacts: { label: "Page builder", model: "gpt-6-luna", claude: "claude-opus-5-5" },
  titles: { label: "Chat titles", model: "gpt-6-luna", claude: "claude-haiku-5-5" },
  voice_call: { label: "Voice call", model: "gpt-6-luna", claude: "claude-opus-5-5" },
} as const;
export type AiAgent = keyof typeof AI_AGENTS;
export const AI_AGENT_KEYS = Object.keys(AI_AGENTS) as AiAgent[];
export const VOICES = ["marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"] as const;
export const DEFAULT_VOICE = VOICES[0];
export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
