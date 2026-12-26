"use client";

import { createContext, isValidElement, memo, useContext, useMemo, useState, useEffect, useRef } from "react";
import Link from "next/link";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Plugin } from "unified";
import type { Root } from "mdast";
import { ChatChart } from "./chat-chart";
import { IouCard, DecisionCard, ProposalGroup } from "./decision-card";
import { CITATION_PATTERN, parseCitation, type Citation, attachmentId, type ChatAttachment, locationLabel } from "@/lib/ai/chat-tree";
import { createPortal } from "react-dom";
import { FileText, X } from "lucide-react";
import type { CitedSection } from "@/lib/ai/documents/read";

const appLinks: Plugin<[], Root> = () => tree => {
  function visit(parent: { children?: unknown[] }) {
    if (!parent.children) return;
    parent.children = parent.children.flatMap(child => {
      const node = child as { type: string; value?: string; children?: unknown[] };
      if (["code", "inlineCode", "link", "image"].includes(node.type)) return [node];
      if (node.type !== "text") { visit(node); return [node]; }
      const pattern = /\/money\/transactions\?[\w=&%.-]+/gi;
      const parts: unknown[] = []; let start = 0;
      for (const match of (node.value ?? "").matchAll(pattern)) {
        parts.push({ type: "text", value: node.value!.slice(start, match.index) });
        const label = /[?&]transaction=/.test(match[0]) ? "Open transaction and Undo" : "Open matching transactions";
        parts.push({ type: "link", url: match[0], children: [{ type: "text", value: label }] });
        start = match.index + match[0].length;
      }
      return parts.length ? [...parts, { type: "text", value: node.value!.slice(start) }] : [node];
    });
  }
  visit(tree);
};
function CodeBlock({ children }: { children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return <div className="ai-code"><div className="ai-code-header"><span>Code · display only</span><button type="button" onClick={async event => {
    const text = event.currentTarget.closest(".ai-code")?.querySelector("pre")?.textContent ?? "";
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); }
  }}>{copied ? "Copied" : "Copy code"}</button></div><pre>{children}</pre></div>;
}
type Cited = { file: ChatAttachment; citation: Citation };
const Citations = createContext<Cited[]>([]);
const CITE_HREF = /^#moneo-cite-(\d+)$/;
function withCitations(content: string, files: ChatAttachment[], streaming = false) {
  const cited: Cited[] = [];
  const text = (streaming ? content.replace(/\{\{[^}]*\}?$/, "") : content).split(/(```[\s\S]*?(?:```|$))/).map((part, index) => index % 2 ? part
    : part.replace(CITATION_PATTERN, (...match) => {
      const citation = parseCitation(match as unknown as RegExpMatchArray);
      const file = citation && files.findLast(item => attachmentId(item.path) === citation.id);
      if (!citation || !file) return "";
      cited.push({ file, citation });
      return `[source](#moneo-cite-${cited.length - 1})`;
    })).join("");
  return { text, cited };
}
function CitationLink({ href, children }: { href: string; children?: React.ReactNode }) {
  const cited = useContext(Citations)[Number(CITE_HREF.exec(href)?.[1])];
  return cited ? <CitationChip file={cited.file} citation={cited.citation} /> : <span>{children}</span>;
}
const remarkPlugins = [remarkGfm, appLinks];
const components: Components = {
  h1: ({ children }) => <h2>{children}</h2>,
  img: () => null,
  pre: ({ children }) => {
    const code = isValidElement<{ className?: string; children?: unknown }>(children) ? children.props : null;
    if (code?.className?.includes("language-moneo-chart") && typeof code.children === "string") return <ChatChart source={code.children} />;
    const proposalId = code?.className?.includes("language-moneo-proposal") && typeof code.children === "string" ? /^[0-9a-f-]{36}$/i.exec(code.children.trim())?.[0] : undefined;
    if (proposalId) return <IouCard id={proposalId} />;
    if (code?.className?.includes("language-moneo-proposals") && typeof code.children === "string") return <ProposalGroup source={code.children} />;
    if (code?.className?.includes("language-moneo-decision") && typeof code.children === "string") return <DecisionCard source={code.children} />;
    return <CodeBlock>{children}</CodeBlock>;
  },
  table: ({ children }) => <div className="ai-table"><table>{children}</table></div>,
  a: ({ href, children }) => {
    if (!href) return <span>{children}</span>;
    if (CITE_HREF.test(href)) return <CitationLink href={href}>{children}</CitationLink>;
    if (href.startsWith("/") && !href.startsWith("//")) return <Link href={href}>{children}</Link>;
    return <span>{children}</span>;
  },
};
const withoutUnfinishedLink = (text: string) => text.replace(/\[[^\]\n]*(\]\([^)\n]*)?$/, "");
export const AiMessage = memo(function AiMessage({ content, streaming = false, files = NO_FILES }: { content: string; streaming?: boolean; files?: ChatAttachment[] }) {
  const { text, cited } = useMemo(() => withCitations(content, files, streaming), [content, files, streaming]);
  return <Citations.Provider value={cited}><div className="ai-markdown"><Markdown remarkPlugins={remarkPlugins} skipHtml components={components}>{streaming ? withoutUnfinishedLink(text) : text}</Markdown></div></Citations.Provider>;
});
const NO_FILES: ChatAttachment[] = [];

const fileUrl = (file: ChatAttachment) => `/api/chat/attachments?${new URLSearchParams({ path: file.path })}`;
function Highlighted({ text, quote }: { text: string; quote?: string }) {
  const words = quote?.trim().split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words?.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${words.join("\\s+")})`, "gi"));
  return <>{parts.map((part, index) => index % 2 ? <mark key={index} className="rounded bg-ai-soft px-0.5 text-foreground">{part}</mark> : part)}</>;
}
function SectionView({ section, quote }: { section: CitedSection; quote?: string }) {
  if (section.kind === "empty") return <p className="text-sm text-muted-foreground">{section.message}</p>;
  if (section.kind === "text") return <div className="space-y-3">{section.blocks.map(block => <div key={block.label} data-target={block.target || undefined}
    className={`rounded-lg p-3 text-sm ${block.target ? "border border-ai-border bg-ai-soft/40" : "text-muted-foreground"}`}>
    <p className="mb-1 text-xs font-medium text-muted-foreground">{block.label}</p>
    <p className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${block.heading ? "font-semibold" : ""}`}>{block.target ? <Highlighted text={block.text} quote={quote} /> : block.text}</p>
  </div>)}</div>;
  return <div className="overflow-x-auto rounded-lg border border-border">
    <table className="min-w-full text-xs tabular-nums">
      <thead className="bg-muted text-muted-foreground"><tr><th className="px-2 py-1 text-right font-medium" scope="col">{section.sheet || "Row"}</th>{section.columns.map(column => <th key={column} scope="col" className="px-2 py-1 text-left font-medium">{column}</th>)}</tr></thead>
      <tbody>{section.rows.map(row => <tr key={row.n} className="border-t border-border">
        <th scope="row" className="bg-muted px-2 py-1 text-right font-medium text-muted-foreground">{row.n}</th>
        {row.cells.map((cell, index) => <td key={index} data-target={row.target[index] || undefined} className={`max-w-64 truncate px-2 py-1 ${row.target[index] ? "bg-ai-soft font-medium outline outline-1 -outline-offset-1 outline-ai-border" : ""}`} title={cell}>{cell}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}
function DocumentViewer({ file, citation, label, onClose }: { file: ChatAttachment; citation: Citation; label: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<CitedSection | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/chat/attachments/section?${new URLSearchParams({ path: file.path, location: citation.location ?? "" })}`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : Promise.reject(new Error("Not found"))).then(setSection)
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [file.path, citation.location]);
  useEffect(() => { if (section) dialog.current?.querySelector("[data-target]")?.scrollIntoView({ block: "center" }); }, [section]);
  return <dialog ref={dialog} aria-label={label} onClose={onClose} onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}
    className="m-auto mb-0 max-h-[85dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl border border-border bg-background p-5 text-foreground backdrop:bg-black/40 sm:mb-auto sm:rounded-2xl">
    <div className="mb-3 flex items-center gap-2"><h2 className="mr-auto min-w-0 truncate font-display text-lg font-semibold">{label}</h2>
      <a href={fileUrl(file)} target="_blank" rel="noreferrer" className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted">Open file</a>
      <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="rounded-lg p-2 hover:bg-muted"><X className="size-4" aria-hidden="true" /></button></div>
    {citation.quote && <p className="mb-3 text-sm text-muted-foreground">“{citation.quote}”</p>}
    {failed ? <p role="alert" className="text-sm text-danger">This part of the file could not be loaded.</p> : section ? <SectionView section={section} quote={citation.quote} />
      : <p role="status" className="text-sm text-muted-foreground">Loading…</p>}
  </dialog>;
}
function CitationChip({ file, citation }: { file: ChatAttachment; citation: Citation }) {
  const [open, setOpen] = useState(false);
  const where = citation.parsed ? locationLabel(citation.parsed) : "";
  const label = where ? `${file.name} · ${where}` : file.name;
  const chip = "mx-0.5 inline-flex max-w-56 items-center gap-1 rounded-full border border-border bg-muted px-2 py-px align-[1px] text-xs font-normal text-muted-foreground no-underline hover:border-muted-foreground/60 hover:text-foreground";
  const content = <><FileText className="size-3 shrink-0" aria-hidden="true" /><span className="min-w-0 truncate">{file.name}</span>{where && <span className="shrink-0">· {where}</span>}</>;
  if (file.type === "application/pdf" || file.type.startsWith("image/") || !citation.parsed) {
    const page = citation.parsed?.kind === "page" ? `#page=${citation.parsed.from}` : "";
    return <a href={`${fileUrl(file)}${page}`} target="_blank" rel="noreferrer" className={chip} aria-label={label} title={citation.quote ? `“${citation.quote}”` : label}>{content}</a>;
  }
  return <><button type="button" onClick={() => setOpen(true)} className={chip} aria-label={label} title={citation.quote ? `“${citation.quote}”` : label}>{content}</button>
    {open && createPortal(<DocumentViewer file={file} citation={citation} label={label} onClose={() => setOpen(false)} />, document.body)}</>;
}
