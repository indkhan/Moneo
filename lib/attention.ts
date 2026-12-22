import { cache } from "react";
import { STANDALONE_KINDS } from "@/lib/ai/open-proposals";
import type { Db } from "@/lib/database";

export type AttentionItem = { key: string; kind: "import" | "analysis" | "chat"; id: string; at: string; title: string; detail: string; href: string; action: string; dismissible: boolean };

const UNRESOLVED = "and(status.eq.failed,attention_dismissed_at.is.null)";
const UNFINISHED_IMPORTS = `${UNRESOLVED},and(status.eq.completed,review_rows.gt.0),and(status.eq.completed,classification_review_rows.gt.0)`;
const LIMIT = 100;
const short = (value: string | null, max = 160) => !value ? "" : value.length > max ? `${value.slice(0, max)}…` : value;

type ChatRow = { id: string; conversation_id: string; created_at: string; updated_at: string };

async function loadChats(db: Db, workspaceId: string): Promise<AttentionItem[]> {
  const [held, failed] = await Promise.all([
    db.from("agent_proposals").select("id, title, chat_request_id").eq("workspace_id", workspaceId).in("status", ["proposed", "failed"]).not("chat_request_id", "is", null).not("kind", "in", `(${STANDALONE_KINDS.join(",")})`).order("created_at", { ascending: false }).limit(1000),
    db.from("chat_requests").select("id, conversation_id, created_at, updated_at").eq("workspace_id", workspaceId).eq("status", "failed").is("attention_dismissed_at", null).order("created_at", { ascending: false }).limit(LIMIT),
  ]);
  if (held.error) throw held.error;
  if (failed.error) throw failed.error;
  const titles = new Map<string, string[]>();
  for (const row of held.data) if (row.chat_request_id) titles.set(row.chat_request_id, [...(titles.get(row.chat_request_id) ?? []), row.title]);
  const waitingIds = [...titles.keys()].slice(0, LIMIT), conversations = [...new Set(failed.data.map(row => row.conversation_id))];
  const [waiting, recovered] = await Promise.all([
    waitingIds.length ? db.from("chat_requests").select("id, conversation_id, created_at, updated_at").eq("workspace_id", workspaceId).in("id", waitingIds) : null,
    conversations.length ? db.from("chat_requests").select("conversation_id, created_at, regenerates").eq("workspace_id", workspaceId).eq("status", "completed").in("conversation_id", conversations).order("created_at", { ascending: false }).limit(200) : null,
  ]);
  if (waiting?.error) throw waiting.error;
  if (recovered?.error) throw recovered.error;
  const answered = recovered?.data ?? [];
  const resolved = (row: ChatRow) => answered.some(item => item.regenerates === row.id || (item.conversation_id === row.conversation_id && item.created_at > row.created_at));
  const base = (row: ChatRow) => ({ key: `chat:${row.id}`, kind: "chat" as const, id: row.id, at: row.updated_at, href: `/ai?conversation=${row.conversation_id}` });
  return [
    ...(waiting?.data ?? []).map(row => {
      const cards = titles.get(row.id) ?? [], title = short(cards.find(Boolean) ?? "", 120);
      return { ...base(row), title: title || "Waiting in chat", detail: cards.length > 1 ? `${cards.length} cards in chat` : "In chat", action: "Review", dismissible: false };
    }),
    ...failed.data.filter(row => !titles.has(row.id) && !resolved(row)).map(row => ({ ...base(row), title: "Chat reply failed", detail: "", action: "Open", dismissible: true })),
  ];
}

export const loadAttention = cache(async (db: Db, workspaceId: string): Promise<AttentionItem[]> => {
  const [imports, jobs, chats] = await Promise.all([
    db.from("imports").select("id, filename, status, review_rows, classification_review_rows, error, created_at").eq("workspace_id", workspaceId).neq("status", "undone").or(UNFINISHED_IMPORTS).order("created_at", { ascending: false }).limit(LIMIT),
    db.from("background_jobs").select("id, updated_at").eq("workspace_id", workspaceId).eq("kind", "financial_review").eq("status", "failed").is("attention_dismissed_at", null).order("created_at", { ascending: false }).limit(LIMIT),
    loadChats(db, workspaceId),
  ]);
  if (imports.error) throw imports.error;
  if (jobs.error) throw jobs.error;
  return [
    ...imports.data.map(row => {
      const failed = row.status === "failed", rows = row.review_rows + row.classification_review_rows;
      return { key: `import:${row.id}`, kind: "import" as const, id: row.id, at: row.created_at, title: row.filename, detail: failed ? short(row.error) || "Import failed" : `${rows} ${rows === 1 ? "row" : "rows"} to check`,
        href: failed ? "/import" : `/import/${row.id}/review`, action: failed ? "Retry" : "Check", dismissible: failed };
    }),
    ...jobs.data.map(row => ({ key: `analysis:${row.id}`, kind: "analysis" as const, id: row.id, at: row.updated_at, title: "Financial review stopped", detail: "", href: `/ai/activity/${row.id}?from=attention`, action: "Open", dismissible: true })),
    ...chats,
  ].sort((a, b) => b.at.localeCompare(a.at));
});
