import "server-only";
import { z } from "zod";
import type { Db } from "@/lib/database";
import { readSettings } from "@/lib/workspace-settings";
import { LOG_AREAS, LOG_AUDIO_BUCKET, LOG_LEVELS, type LogArea, type LogLevel, type LogRetention } from "./options";
import { containingText } from "@/lib/like-pattern";
import { calendarDate, calendarDayBoundary, daysBefore } from "@/lib/finance/calendar";

export const LOG_PAGE = 100;
export const LOG_REPORT_LIMIT = 2000;
const LOG_WINDOWS = { "1h": 3_600_000, "24h": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000, all: null } as const;
export type LogWindow = keyof typeof LOG_WINDOWS;
export const logFilterSchema = z.object({
  level: z.enum(LOG_LEVELS).optional().catch(undefined),
  area: z.enum(LOG_AREAS).optional().catch(undefined),
  window: z.enum(Object.keys(LOG_WINDOWS) as [LogWindow, ...LogWindow[]]).catch("7d").default("7d"),
  q: z.string().trim().max(200).optional().catch(undefined),
  before: z.iso.datetime({ offset: true }).optional().catch(undefined),
});
export type LogFilter = z.infer<typeof logFilterSchema>;
const COLUMNS = "id, created_at, level, area, event, message, details, conversation_id, usage_id, agent_run_id, job_id, audio_path";
export async function listLogs(db: Db, workspaceId: string, filter: LogFilter, now: Date, limit = LOG_PAGE): Promise<LogEntryView[]> {
  let query = db.from("app_logs").select(COLUMNS).eq("workspace_id", workspaceId);
  if (filter.level) query = query.eq("level", filter.level);
  if (filter.area) query = query.eq("area", filter.area);
  const span = LOG_WINDOWS[filter.window];
  if (span !== null) query = query.gte("created_at", new Date(now.getTime() - span).toISOString());
  if (filter.before) query = query.lt("created_at", filter.before);
  if (filter.q) query = query.or(`message.ilike.${JSON.stringify(containingText(filter.q))},event.ilike.${JSON.stringify(containingText(filter.q))}`);
  const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
  if (error) throw new Error(`Logs could not be read: ${error.message}`);
  return data as LogEntryView[];
}
export async function knownNames(db: Db, workspaceId: string): Promise<string[]> {
  const [accounts, merchants, wealth, counterparties] = await Promise.all([
    db.from("accounts").select("name").eq("workspace_id", workspaceId).limit(1000),
    db.from("merchants").select("name").eq("workspace_id", workspaceId).limit(5000),
    db.from("wealth_items").select("name").eq("workspace_id", workspaceId).limit(1000),
    db.from("bank_transaction_raw").select("counterparty_name").eq("workspace_id", workspaceId).not("counterparty_name", "is", null).limit(5000),
  ]);
  for (const result of [accounts, merchants, wealth, counterparties]) if (result.error) throw new Error(`Names for redaction could not be read: ${result.error.message}`);
  return [...(accounts.data ?? []), ...(merchants.data ?? []), ...(wealth.data ?? [])].map(row => row.name)
    .concat((counterparties.data ?? []).flatMap(row => row.counterparty_name ? [row.counterparty_name] : []));
}
async function removeAudio(db: Db, paths: string[]) {
  for (let start = 0; start < paths.length; start += 1000) {
    const removed = await db.storage.from(LOG_AUDIO_BUCKET).remove(paths.slice(start, start + 1000));
    if (removed.error) throw new Error(`Log audio could not be removed: ${removed.error.message}`);
  }
}
async function deleteLogsBefore(db: Db, workspaceId: string, cutoff: string | null) {
  let removed = 0;
  for (;;) {
    let expired = db.from("app_logs").select("id, audio_path").eq("workspace_id", workspaceId);
    if (cutoff) expired = expired.lt("created_at", cutoff);
    const { data, error } = await expired.order("created_at").limit(1000);
    if (error) throw new Error(`Expired logs could not be read: ${error.message}`);
    if (!data.length) return removed;
    await removeAudio(db, data.flatMap(row => row.audio_path ? [row.audio_path] : []));
    const deleted = await db.from("app_logs").delete().eq("workspace_id", workspaceId).in("id", data.map(row => row.id));
    if (deleted.error) throw new Error(`Expired logs could not be deleted: ${deleted.error.message}`);
    removed += data.length;
  }
}
export async function deleteAllLogs(db: Db, workspaceId: string) {
  const removed = await deleteLogsBefore(db, workspaceId, null);
  for (;;) {
    const listed = await db.storage.from(LOG_AUDIO_BUCKET).list(workspaceId, { limit: 1000 });
    if (listed.error) throw new Error(`Log audio could not be listed: ${listed.error.message}`);
    if (!listed.data.length) return removed;
    await removeAudio(db, listed.data.map(file => `${workspaceId}/${file.name}`));
  }
}
export async function deleteExpiredLogs(db: Db, now: Date) {
  const { data, error } = await db.from("workspaces").select("id, workspace_settings(*)");
  if (error) throw new Error(`Workspaces could not be read: ${error.message}`);
  let removed = 0;
  for (const row of data) {
    const stored = Array.isArray(row.workspace_settings) ? row.workspace_settings[0] : row.workspace_settings;
    const settings = readSettings(stored);
    const cutoff = logCutoff(settings.log_retention, now, settings.timezone);
    if (cutoff) removed += await deleteLogsBefore(db, row.id, cutoff);
  }
  return removed;
}

export type LogEntryView = {
  id: string; created_at: string; level: LogLevel; area: LogArea; event: string; message: string; details: unknown;
  conversation_id: string | null; usage_id: string | null; agent_run_id: string | null; job_id: string | null; audio_path: string | null;
};
export type ReportEntry = { time: string; level: LogLevel; area: LogArea; event: string; message: string; details?: unknown; links?: Record<string, string>; audio?: "not included" };
const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|authori[sz]ation|cookie|credential|session|^key$|private/i;
const AMOUNT_KEY = /amount|balance|_minor$|^minor|price|value$|total$|cost|salary|income|limit/i;
const NAME_KEY = /name$|^name|merchant|counterpart|payee|payer|creditor|debtor|description|title|account$|holder|owner|email|iban|bic/i;
const FREE_TEXT_KEY = /^(text|reasoning|thinking|prompt|content|transcript|messages|reply|input|output|instructions|system|query|body|words)$/i;
const SAFE_KEY = /^(model|modelId|model_id|engine|task|status|stage|kind|finishReason|finish_reason|toolName|tool_name|level|area|event|code|errorName|error_kind|durationMs|duration_ms|chars)$/i;
const CURRENCY = String.raw`(?:[€$£¥₹₣]|\b(?:EUR|USD|GBP|CHF|JPY|SEK|NOK|DKK|PLN|CZK|HUF|INR|CAD|AUD)\b)`;
const PROTECTED = [
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g,
];
const REPLACEMENTS: [RegExp, string][] = [
  [/\b[A-Za-z]:(\\{1,2}|\/)(?:Users|Documents and Settings)\1[^\\/\s"']+/gi, "~"],
  [/(?<![\w.])\/(?:Users|home)\/[^/\s"']+/g, "~"],
  [/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, "[secret]"],
  [/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, "[email]"],
  [/\b(?:bearer|basic)\s+[\w.~+/=-]{8,}/gi, "[secret]"],
  [/\beyJ[\w-]{5,}\.[\w-]{5,}(?:\.[\w-]+)?/g, "[secret]"],
  [/\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[abpr]|sess|AKIA)[-_][\w-]{8,}/g, "[secret]"],
  [/\b((?:api[-_]?key|access[-_]?token|refresh[-_]?token|token|secret|password|passwd|client[-_]?secret|key)\s*[=:]\s*)["']?[^\s"'&,;]+/gi, "$1[secret]"],
  [/(?<![\w+/-])[A-Za-z0-9+/_-]{32,}={0,2}(?![\w+/-])/g, "[secret]"],
  [/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}\b/g, "[iban]"],
  [new RegExp(String.raw`${CURRENCY}\s?[-−+]?\d(?:[\d.,'’\s]*\d)?`, "g"), "[amount]"],
  [new RegExp(String.raw`[-−+]?\d(?:[\d.,'’ ]*\d)?\s?${CURRENCY}`, "g"), "[amount]"],
  [/(?<![\w.])[-−]?\d{1,3}(?:[.,'’ ]\d{3})*[.,]\d{2}(?!\d)/g, "[amount]"],
  [/(?<![\w-])\d(?:[ -]?\d){7,}(?![\w-])/g, "[number]"],
];
const ERROR_NAME = /^[A-Z][A-Za-z_]*(Error|Exception)$/;
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function redactText(text: string, names: readonly string[] = []): string {
  const kept: string[] = [];
  let out = text;
  for (const pattern of PROTECTED) out = out.replace(pattern, match => `\u0000${kept.push(match) - 1}\u0000`);
  const known = [...new Set(names.map(name => name.trim()).filter(name => name.length >= 3))].sort((a, b) => b.length - a.length);
  for (const name of known) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, "giu"), "[name]");
  for (const [pattern, replacement] of REPLACEMENTS) out = out.replace(pattern, replacement);
  return out.replace(/\u0000(\d+)\u0000/g, (_, index: string) => kept[Number(index)] ?? "");
}
export function redactValue(value: unknown, names: readonly string[] = [], key = ""): unknown {
  if (value === null || value === undefined || typeof value === "boolean") return value;
  if (key && !SAFE_KEY.test(key)) {
    if (SECRET_KEY.test(key)) return "[secret]";
    if (FREE_TEXT_KEY.test(key)) return typeof value === "string" ? `[text, ${value.length} chars]` : "[text]";
    if (AMOUNT_KEY.test(key) && (typeof value === "number" || typeof value === "string")) return "[amount]";
    if (NAME_KEY.test(key) && (typeof value === "string" || typeof value === "number") && !ERROR_NAME.test(String(value))) return "[name]";
  }
  if (typeof value === "number") return value;
  if (typeof value === "string") return redactText(value, names);
  if (Array.isArray(value)) return value.map(item => redactValue(item, names, key));
  if (typeof value === "object" && "truncated" in value && value.truncated === true
    && "size" in value && typeof value.size === "number" && "start" in value && typeof value.start === "string")
    return { truncated: true, size: value.size };
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, redactValue(item, names, field)]));
  return "[value]";
}
export function redactEntries(entries: readonly LogEntryView[], names: readonly string[] = []): ReportEntry[] {
  return entries.map(entry => {
    const links = Object.fromEntries(([["conversation", entry.conversation_id], ["usage", entry.usage_id], ["agent_run", entry.agent_run_id], ["job", entry.job_id]] as const)
      .flatMap(([label, id]) => id ? [[label, id]] : []));
    return {
      time: entry.created_at, level: entry.level, area: entry.area, event: entry.event, message: redactText(entry.message, names),
      ...(entry.details === null || entry.details === undefined ? {} : { details: redactValue(entry.details, names) }),
      ...(Object.keys(links).length ? { links } : {}),
      ...(entry.audio_path ? { audio: "not included" as const } : {}),
    };
  });
}
export function reportText(entries: readonly ReportEntry[], header: string): string {
  const lines = entries.map(entry => {
    const extra = [
      entry.details === undefined ? null : `  details: ${JSON.stringify(entry.details)}`,
      entry.links ? `  links: ${JSON.stringify(entry.links)}` : null,
      entry.audio ? "  audio: not included" : null,
    ].filter((line): line is string => line !== null);
    return [`${entry.time} ${entry.level.toUpperCase()} [${entry.area}] ${entry.event}: ${entry.message}`, ...extra].join("\n");
  });
  return [header, "", ...lines].join("\n");
}

export function logCutoff(retention: LogRetention, now: Date, timeZone: string): string | null {
  if (retention === "forever") return null;
  const today = calendarDate(now, timeZone);
  const first = daysBefore(today, Number(retention));
  return calendarDayBoundary(first, timeZone);
}
