import { calendarDate, daysBefore } from "@/lib/finance/calendar";
import type { HistoryThread } from "./conversation-history";
import { AI_AGENTS, type AiAgent } from "@/lib/workspace-settings-options";
import { ANTIGRAVITY_PREFIX, antigravityModelId, isAntigravityModel } from "./antigravity-ids";
import type { AiSource } from "./chatgpt";

export type ChatNode = { id: string; parent: string | null; regenerates: string | null; created_at: string };
export type PathStep = { after: string | null; question: string; answer: string; questions: string[]; answers: string[] };
export type ChatPicks = Record<string, string>;
export const questionPick = (step: Pick<PathStep, "after" | "questions">) => `after:${step.after ?? "start"}:${step.questions.length}`;
export const answerPick = (step: Pick<PathStep, "question" | "answers">) => `of:${step.question}:${step.answers.length}`;
export function ancestors(nodes: ChatNode[], leaf: string | null): ChatNode[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const path: ChatNode[] = [];
  for (let node = leaf ? byId.get(leaf) : undefined; node; node = node.parent ? byId.get(node.parent) : undefined) path.push(node);
  return path.reverse();
}
export function visiblePath(nodes: ChatNode[], picks: ChatPicks = {}): PathStep[] {
  const sorted = [...nodes].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const known = new Set(sorted.map(node => node.id));
  const children = new Map<string | null, ChatNode[]>();
  for (const node of sorted) {
    const key = node.parent && known.has(node.parent) ? node.parent : null;
    children.set(key, [...children.get(key) ?? [], node]);
  }
  const newest = new Map<string, string>();
  const latest = (node: ChatNode): string => {
    const value = newest.get(node.id) ?? (children.get(node.id) ?? []).map(latest).reduce((max, time) => time > max ? time : max, node.created_at);
    newest.set(node.id, value);
    return value;
  };
  const newestOf = (options: ChatNode[], score: (node: ChatNode) => string) => options.reduce((best, node) => score(node) >= score(best) ? node : best);
  const steps: PathStep[] = [];
  for (let after: string | null = null; ;) {
    const here: ChatNode[] = children.get(after) ?? [];
    const questions = here.filter(node => !node.regenerates || !here.some(other => other.id === node.regenerates));
    if (!questions.length) return steps;
    const versionsOf = (question: ChatNode) => here.filter(node => node.id === question.id || node.regenerates === question.id);
    const ids = questions.map(node => node.id);
    const question = questions.find(node => node.id === picks[questionPick({ after, questions: ids })])
      ?? newestOf(questions, node => versionsOf(node).map(latest).reduce((max, time) => time > max ? time : max));
    const versions = versionsOf(question);
    const answers = versions.map(node => node.id);
    const answer = versions.find(node => node.id === picks[answerPick({ question: question.id, answers })]) ?? newestOf(versions, latest);
    steps.push({ after, question: question.id, answer: answer.id, questions: ids, answers });
    after = answer.id;
  }
}
export function branchOf(nodes: ChatNode[], end: string | null): Set<string> {
  const branch = new Set(ancestors(nodes, end).map(node => node.id));
  if (!end || !branch.has(end)) return branch;
  const children = Map.groupBy(nodes, node => node.parent);
  for (let frontier = [end]; frontier.length;) frontier = frontier.flatMap(id => (children.get(id) ?? []).map(child => (branch.add(child.id), child.id)));
  return branch;
}
type BranchVersion = { version: number; request_id: string | null };
const newest = <T extends BranchVersion>(rows: T[]) => rows.reduce<T | undefined>((found, row) => !found || row.version > found.version ? row : found, undefined);
export const versionsOnBranch = <T extends BranchVersion>(rows: T[], branch: Set<string>) => rows.filter(row => !row.request_id || branch.has(row.request_id));
export const newestOnBranch = <T extends BranchVersion>(rows: T[], branch: Set<string>) => newest(versionsOnBranch(rows, branch));
export function picksTo(nodes: ChatNode[], end: string | null): ChatPicks {
  const picks: ChatPicks = {};
  ancestors(nodes, end).forEach((node, index) => {
    const step = visiblePath(nodes, picks)[index];
    if (!step) return;
    picks[questionPick(step)] = node.regenerates && step.questions.includes(node.regenerates) ? node.regenerates : node.id;
    const chosen = visiblePath(nodes, picks)[index];
    if (chosen) picks[answerPick(chosen)] = node.id;
  });
  return picks;
}

export function threadGroups(threads: HistoryThread[], today: string, timeZone: string, locale: string) {
  const yesterday = daysBefore(today, 1), week = daysBefore(today, 7);
  const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone });
  const groups: { label: string; threads: HistoryThread[] }[] = [];
  for (const thread of threads) {
    const at = new Date(thread.created_at), day = calendarDate(at, timeZone);
    const label = day >= today ? "Today" : day === yesterday ? "Yesterday" : day > week ? "Last 7 days" : month.format(at);
    const group = groups.find(item => item.label === label);
    if (group) group.threads.push(thread); else groups.push({ label, threads: [thread] });
  }
  return groups;
}

export const ATTACHMENT_TYPES = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/csv": "csv", "text/tab-separated-values": "tsv",
} as const;
export type AttachmentType = keyof typeof ATTACHMENT_TYPES;
export type ChatAttachment = { path: string; name: string; type: AttachmentType };
export const ATTACHMENT_ACCEPT = [...Object.keys(ATTACHMENT_TYPES), ...Object.values(ATTACHMENT_TYPES).map(extension => `.${extension}`)].join(",");
export const ATTACHMENT_HINT = "a photo (JPEG, PNG, WebP), PDF, Word (DOCX), PowerPoint (PPTX), Excel (XLSX) or CSV file";
export const MAX_ATTACHMENTS = 4;
export const ATTACHMENT_ONLY_MESSAGE = "Here is a file I attached.";
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_ATTACHMENT_LABEL = "25 MB";
export const isImage = (type: AttachmentType) => type.startsWith("image/");
export const attachmentId = (path: string) => path.slice(37, 45);

export type DocumentLocation =
  | { kind: "page" | "slide" | "para"; from: number; to: number }
  | { kind: "cells"; sheet?: string; fromRow: number; toRow: number; fromColumn: number; toColumn: number };
const columnNumber = (letters: string) => [...letters.toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0);
export function columnLetters(column: number) {
  let letters = "";
  for (let rest = column; rest > 0; rest = Math.floor((rest - 1) / 26)) letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
  return letters;
}
export const sheetPrefix = (sheet: string | undefined) => !sheet ? "" : /^[A-Za-z_][\w.]*$/.test(sheet) ? `${sheet}!` : `'${sheet.replace(/'/g, "''")}'!`;
const MAX_INDEX = 1_000_000;
const RANGE = /^(p|page|slide|para|¶)\.?\s?(\d{1,7})(?:\s?[-–]\s?(\d{1,7}))?$/i;
const CELL = /^([A-Z]{1,3})(\d{1,7})$/i;
export function parseLocation(text: string): DocumentLocation | null {
  const value = text.trim();
  const range = RANGE.exec(value);
  if (range) {
    const kind = range[1].toLowerCase();
    const from = Number(range[2]), to = Number(range[3] ?? range[2]);
    if (from < 1 || to < from || to > MAX_INDEX) return null;
    return { kind: kind === "p" || kind === "page" ? "page" : kind === "slide" ? "slide" : "para", from, to };
  }
  const sheetMatch = /^(?:'((?:[^']|'')+)'|([^!'\s]+))!(.+)$/.exec(value);
  const sheet = sheetMatch ? (sheetMatch[1]?.replace(/''/g, "'") ?? sheetMatch[2]) : undefined;
  const cells = (sheetMatch ? sheetMatch[3] : value).split(":");
  if (cells.length > 2) return null;
  const [start, end] = cells.map(cell => CELL.exec(cell));
  if (!start || (cells.length === 2 && !end)) return null;
  const last = end ?? start;
  const fromColumn = columnNumber(start[1]), toColumn = columnNumber(last[1]), fromRow = Number(start[2]), toRow = Number(last[2]);
  if (fromRow < 1 || toRow < fromRow || toColumn < fromColumn || toRow > MAX_INDEX || toColumn > 16_384) return null;
  return { kind: "cells", ...(sheet ? { sheet } : {}), fromRow, toRow, fromColumn, toColumn };
}
export function locationLabel(location: DocumentLocation) {
  if (location.kind === "cells") {
    const start = `${columnLetters(location.fromColumn)}${location.fromRow}`, end = `${columnLetters(location.toColumn)}${location.toRow}`;
    return `${sheetPrefix(location.sheet)}${start}${end === start ? "" : `:${end}`}`;
  }
  const span = location.to === location.from ? `${location.from}` : `${location.from}–${location.to}`;
  return location.kind === "page" ? `p.${span}` : location.kind === "slide" ? `slide ${span}` : `¶${span}`;
}
export type Citation = { id: string; location?: string; quote?: string; parsed?: DocumentLocation };
export const CITATION_PATTERN = /\{\{cite\s+([0-9a-f]{8})(?:\s+('(?:[^'\n]|'')+'![^\s"{}]+|[^\s"{}]+))?(?:\s+"([^"\n{}]{1,300})")?\s*\}\}/gi;
export function parseCitation(match: RegExpMatchArray): Citation | null {
  const id = match[1]?.toLowerCase();
  if (!id || !/^[0-9a-f]{8}$/.test(id)) return null;
  const rawLocation = match[2];
  if (rawLocation !== undefined && rawLocation.length > 140) return null;
  const quote = match[3]?.trim();
  if (quote !== undefined && (quote.length < 1 || quote.length > 300)) return null;
  const location = rawLocation ? parseLocation(rawLocation) : null;
  return location ? { id, location: rawLocation, ...(quote ? { quote } : {}), parsed: location } : { id, ...(quote ? { quote } : {}) };
}
export const citations = (text: string) => [...text.matchAll(CITATION_PATTERN)].flatMap(match => parseCitation(match) ?? []);

export type ModelConnections = { openai: boolean; claude: boolean; antigravity: readonly string[] | null; openrouter: boolean };
export function modelIsConnected(id: string, connections: ModelConnections) {
  return isAntigravityModel(id) ? connections.antigravity !== null : id.includes("/") ? connections.openrouter : id.startsWith("claude-") ? connections.claude : connections.openai;
}
export function modelOptions(connections: ModelConnections) {
  return [
    ...(connections.openai ? ["gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-astra", "gpt-6-luna"] : []),
    ...(connections.claude ? ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] : []),
    ...(connections.antigravity ? [ANTIGRAVITY_PREFIX, ...connections.antigravity.map(antigravityModelId)] : []),
    ...(connections.openrouter ? ["openai/gpt-6.1-sol", "anthropic/claude-opus-5.5", "nvidia/nemotron-3.5-lightning:free"] : []),
  ];
}
export function connectedDefault(agent: AiAgent, connections: ModelConnections, source: AiSource) {
  if (connections.antigravity && source === "antigravity") return ANTIGRAVITY_PREFIX;
  if (connections.claude && (source === "claude" || !connections.openai && !connections.openrouter)) return AI_AGENTS[agent].claude;
  if (connections.antigravity && !connections.openai && !connections.openrouter) return ANTIGRAVITY_PREFIX;
  if (!connections.openai && connections.openrouter) return `openai/${AI_AGENTS[agent].model}`;
  return AI_AGENTS[agent].model;
}

export const VOICE_CALL_TITLE = "Voice call";
export const VOICE_NEEDS_OPENAI_KEY = "Talking to Moneo needs an OpenAI API key.";

export const VOICE_CONTEXT = { input: "voice" } as const;
export const isSpoken = (context: unknown) => (context as { input?: unknown } | null)?.input === "voice";
