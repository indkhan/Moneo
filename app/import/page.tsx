"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useHydrated } from "@/lib/use-hydrated";
import { usePolling } from "@/lib/use-polling";
import type { ImportMapping, SourceRow, WorkbookScope } from "@/lib/import/csv";
import { maskAccountNumber } from "@/lib/iban";
import type { FileAccount } from "@/lib/import/destination";
import { WorkbookScopeReview, type WorkbookSheet } from "./workbook-scope";
import { CircleAlert, CirclePause, FileUp, LoaderCircle, Play, Sparkles, Square, Undo2 } from "lucide-react";
import { formatMoney } from "@/lib/finance/format";
import { chip, chipInput, control as input, fieldLabel, ghostButton, outlineButton, primaryButton, quietLink } from "@/components/form-styles";
import { Page, PageHeader, Section, Empty, listRow } from "@/components/ui/page";
import { iconButton } from "@/components/ui/inspector";
import { useWindowEvent } from "@/lib/use-window-event";

type Preview = {
  accountName: string;
  currencyCode: string;
  accounts?: { accountName: string; currencyCode: string; rows: number }[];
  totalRows: number;
  acceptedRows?: number;
  correctedRows?: number;
  excludedRows?: { rowNumber: number; reason: string; sourceRow: SourceRow }[];
  unresolvedRows?: { rowNumber: number; message: string; sourceRow: SourceRow }[];
  pendingRows?: number;
  postedRows?: number;
  classificationReviewRows?: number;
  timestampReviewRequired?: boolean;
  dateRange: { from?: string; to?: string };
  examples: { postedOn: string; description: string; amountMinor: string; currencyCode: string; status?: string; merchant?: string; category?: string }[];
};
type Inspection = { workbook?: {inventory: WorkbookSheet[]}; workbookScope?: WorkbookScope; needsWorkbookSelection?: boolean; headers: string[]; sample: SourceRow[]; mapping: ImportMapping | null; preview: Preview | null;
  format?: string | null; interpretation?: "known" | "proposed" | "reviewed" | "manual"; suggestedAccountName?: string; aiError?: string; previewError?: string; accounts?: FileAccount[]; choices?: { name: string; currencyCode: string }[] };
type ImportStatus = { id: string; filename: string; status: string; run_version: number; total_rows: number; new_rows: number; matched_rows: number; review_rows: number; classification_review_rows?: number; rejected_rows: number; error: string | null; created_at: string };
type HistoryUpdate = Partial<ImportStatus> & Pick<ImportStatus, "id" | "status" | "run_version">;
type UndoPreview = { import_id: string; filename: string; status: string; deletable_transactions: number; deletable_balances: number; blockers: string[]; safe: boolean };

const HISTORY_UNAVAILABLE = "Import history is unavailable. Try again.";
const active = (status: string) => status === "queued" || status === "running";
const MORE_COLUMNS: [string, keyof ImportMapping][] = [
  ["Currency", "currencyColumn"], ["Balance", "balanceColumn"], ["Account name or number", "accountColumn"], ["Product", "productColumn"],
  ["Transaction type", "typeColumn"], ["Fee", "feeColumn"], ["Merchant", "merchantColumn"], ["Category", "categoryColumn"],
  ["Transaction ID", "externalIdColumn"], ["Status", "statusColumn"],
];

function formatMinor(value: string, currency: string) {
  const amount = BigInt(value);
  return `${amount >= 0n ? "+" : ""}${formatMoney(amount, currency)}`;
}


function SourceFields({ row }: { row: SourceRow }) {
  return <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[max-content_1fr]">{Object.entries(row).filter(([column]) => !column.startsWith("__moneo_csv_")).map(([column, value]) =>
    <div key={column} className="contents"><dt className="font-medium text-muted-foreground">{column}</dt><dd className="break-all">{value || "—"}</dd></div>)}</dl>;
}

function SourceRowReview({ row, nextRow, mapping, onDecision }: { row: { rowNumber: number; message: string; sourceRow: SourceRow }; nextRow?: number; mapping: ImportMapping;
  onDecision: (decision: NonNullable<ImportMapping["rowDecisions"]>[number]) => void }) {
  const previous = mapping.rowDecisions?.find(item => item.rowNumber === row.rowNumber);
  const [values, setValues] = useState<SourceRow>({ ...row.sourceRow, ...(previous?.action === "correct" ? previous.values : {}) });
  const [reason, setReason] = useState("");
  const changes = Object.fromEntries(Object.entries(values).filter(([column, value]) => value !== row.sourceRow[column]));
  const parserReview = Boolean(row.sourceRow.__moneo_csv_issue);
  const mappedColumns = Object.entries(mapping).filter(([key, value]) => key.endsWith("Column") && typeof value === "string").map(([, value]) => value as string);
  for (const name of ["type", "fee"]) {
    const column = Object.keys(row.sourceRow).find(key => key.trim().toLowerCase() === name);
    if (column) mappedColumns.push(column);
  }
  const correction = parserReview ? { ...changes, ...Object.fromEntries(mappedColumns.map(column => [column, values[column] ?? ""])) } : changes;
  return <article id={`flagged-row-${row.rowNumber}`} tabIndex={-1} className="scroll-mt-20 border-t border-border py-4 text-sm outline-none">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-medium">Row {row.rowNumber} <span className="ml-1 font-normal text-muted-foreground">{row.message.replace(/^Row \d+: /, "")}</span></h3>
      {nextRow != null && <a className={quietLink} href={`#flagged-row-${nextRow}`}>Next</a>}</div>
    {parserReview && <p className="mt-1 text-warning">Its cells don’t line up with the headers. Check each one.</p>}
    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{Object.keys(row.sourceRow).filter(column => !column.startsWith("__moneo_csv_")).map(column => <label key={column} className={fieldLabel}>{column}<input aria-label={`Source row ${row.rowNumber} ${column}`} className={input} value={values[column]} onChange={event => setValues({ ...values, [column]: event.target.value })} /></label>)}</div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" className={outlineButton} disabled={!Object.keys(correction).length} aria-label={`Use correction for row ${row.rowNumber}`} onClick={() => onDecision({ rowNumber: row.rowNumber, action: "correct", values: correction })}>Use correction</button>
      <span className="px-1 text-muted-foreground">or</span>
      <input className={`${input} w-56 max-sm:flex-1`} maxLength={500} aria-label={`Exclusion reason for row ${row.rowNumber}`} placeholder="Why leave it out?" value={reason} onChange={event => setReason(event.target.value)} />
      <button type="button" className={outlineButton} disabled={!reason.trim()} aria-label={`Exclude row ${row.rowNumber}`} onClick={() => onDecision({ rowNumber: row.rowNumber, action: "exclude", reason })}>Leave out</button>
    </div>
    <details className="mt-3"><summary className={`cursor-pointer ${quietLink}`}>Original row</summary><div className="mt-2"><SourceFields row={row.sourceRow} /></div></details>
  </article>;
}

const day = (iso?: string) => iso ? new Date(`${iso}T12:00`).toLocaleDateString(undefined, { dateStyle: "medium" }) : "";
const NEW_ACCOUNT = "";
function AccountTarget({ label, name, currency, known, choices, onName }: { label: string; name: string; currency: string; known?: FileAccount; choices: { name: string; currencyCode: string }[]; onName: (name: string) => void }) {
  const offered = [...new Set(choices.filter(choice => choice.currencyCode === currency).map(choice => choice.name))], chosen = offered.includes(name), [fresh, setFresh] = useState(chosen ? "" : name);
  return <div className="grid gap-2">
    {!!offered.length && <label className={fieldLabel}>{label}<select className={input} value={chosen ? name : NEW_ACCOUNT} onChange={event => onName(event.target.value || fresh)}>
      <option value={NEW_ACCOUNT}>New account</option>{offered.map(choice => <option key={choice}>{choice}</option>)}</select></label>}
    {chosen && !!known?.already && <p className="text-[13px] text-muted-foreground">{known.already === known.rows ? "All" : known.already} already here</p>}
    {!chosen && <label className={fieldLabel}>{offered.length ? "Name" : label === "Account" ? "Account name" : `Account name, ${label}`}<input className={input} maxLength={100} value={name} onChange={event => { setFresh(event.target.value); onName(event.target.value); }} /></label>}
  </div>;
}

const statementName = (filename: string) => filename.replace(/\.(csv|xlsx)$/i, "").replace(/ bank sync \d{4}-\d{2}-\d{2}$/, "");

function outcome(item: ImportStatus) {
  const parts = [item.new_rows ? `${item.new_rows} new` : "", item.matched_rows ? `${item.matched_rows} known` : "", item.rejected_rows ? `${item.rejected_rows} left out` : ""].filter(Boolean);
  return parts.join(" · ") || "Nothing new";
}

function dayLabel(iso: string) {
  const date = new Date(iso), today = new Date();
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(date.toDateString()).getTime()) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : date.toLocaleDateString(undefined, date.getFullYear() === today.getFullYear() ? { day: "numeric", month: "short" } : { dateStyle: "medium" });
}

export default function ImportPage() {
  const hydrated = useHydrated(), router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [index, setIndex] = useState(0);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [mapping, setMapping] = useState<ImportMapping | null>(null);
  const [stale, setStale] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [edited, setEdited] = useState(false);
  const [splitAmounts, setSplitAmounts] = useState(false);
  const [moreColumnsOpen, setMoreColumnsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [interpreting, setInterpreting] = useState(false);
  const [error, setError] = useState("");
  const [rowsReviewed, setRowsReviewed] = useState(false);
  const [history, setHistory] = useState<ImportStatus[]>([]);
  const [historyState, setHistoryState] = useState<"loading" | "loaded" | "failed">("loading");
  const [confirmedIds, setConfirmedIds] = useState<string[]>([]);
  const [undoId, setUndoId] = useState<string | null>(null);
  const [preview, setPreview] = useState<UndoPreview | null>(null);
  const controlRequests = useRef(new Map<string, string>());
  const inspectionRequest = useRef<AbortController | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const historyRequest = useRef(0);
  const historyApplied = useRef(new Map<string, number>());
  const file = files[index];

  useEffect(() => () => inspectionRequest.current?.abort(), []);
  useEffect(() => { if (inspection) reviewHeading.current?.focus(); }, [inspection]);
  useWindowEvent("beforeunload", event => event.preventDefault(), { active: !!edited });

  function mergeHistory(updates: HistoryUpdate[], requestOrder: number) {
    setHistory((current) => {
      const byId = new Map(current.map((item) => [item.id, item]));
      for (const update of updates) {
        const previous = byId.get(update.id);
        const sameRun = previous && update.run_version === previous.run_version;
        const stage = (status: string) => ["pending", "queued", "running"].indexOf(status);
        const previousStage = previous ? stage(previous.status) : -1;
        const nextStage = stage(update.status);
        const regresses = previous && (previousStage < 0
          ? update.status !== previous.status && !(previous.status === "completed" && update.status === "undone")
          : nextStage >= 0 && nextStage < previousStage);
        if (previous && (update.run_version < previous.run_version || (sameRun &&
          (regresses || (update.status === previous.status && requestOrder < (historyApplied.current.get(update.id) ?? 0)))))) continue;
        if (!previous && !update.filename) continue;
        byId.set(update.id, { ...previous, ...update } as ImportStatus);
        historyApplied.current.set(update.id, Math.max(requestOrder, historyApplied.current.get(update.id) ?? 0));
      }
      return [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 30);
    });
  }

  async function loadHistory() {
    const requestOrder = ++historyRequest.current;
    try {
      const response = await fetch("/api/imports", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error("History unavailable");
      mergeHistory(await response.json(), requestOrder);
      setHistoryState("loaded");
    } catch { setHistoryState("failed"); }
  }

  useEffect(() => {
    const requestOrder = ++historyRequest.current;
    fetch("/api/imports", { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then(async (response) => {
      if (!response.ok) throw new Error("History unavailable");
      mergeHistory(await response.json(), requestOrder);
      setHistoryState("loaded");
    }).catch(() => setHistoryState("failed"));
  }, []);
  usePolling(async (signal) => {
    const requestOrder = ++historyRequest.current;
    try {
      const updates = await Promise.all(history.filter((item) => active(item.status)).map(async (item) => {
        const response = await fetch(`/api/imports/${item.id}`, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
        if (!response.ok) throw new Error("History unavailable");
        return await response.json() as ImportStatus;
      }));
      mergeHistory(updates, requestOrder);
    } catch { if (!signal.aborted) setHistoryState("failed"); }
  }, 3000, history.some((item) => active(item.status)));

  async function inspect(target: File, corrected?: ImportMapping, workbookScope?: WorkbookScope) {
    setRowsReviewed(false);
    inspectionRequest.current?.abort();
    const controller = new AbortController();
    inspectionRequest.current = controller;
    setInterpreting(true);
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("file", target);
      if (corrected) form.set("mapping", JSON.stringify(corrected));
      if (workbookScope) form.set("workbookScope", JSON.stringify(workbookScope));
      const response = await fetch("/api/imports/inspect", { method: "POST", body: form, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]) });
      const result = await response.json() as Inspection & { error?: string };
      if (inspectionRequest.current !== controller) return;
      if (!response.ok) throw new Error(result.error ?? "Inspection failed");
      setInspection(result);
      if (result.needsWorkbookSelection) { setMapping(null); setEditorOpen(false); setStale(false); return; }
      const column = (name: string) => result.headers.find((header: string) => header.toLowerCase() === name);
      const nextMapping: ImportMapping = result.mapping ?? {
        accountName: result.suggestedAccountName ?? target.name.replace(/\.(csv|xlsx)$/i, ""),
        currencyCode: "EUR",
        dateColumn: column("completed date") ?? column("date") ?? column("started date") ?? "",
        descriptionColumn: column("description") ?? "",
        amountColumn: column("amount"),
        dateFormat: "iso",
        amountSign: "signed",
        ...(result.workbookScope ? {workbookScope: result.workbookScope} : {}),
      };
      setMapping(nextMapping);
      setSplitAmounts(!nextMapping.amountColumn && !!(nextMapping.debitColumn || nextMapping.creditColumn));
      setMoreColumnsOpen(MORE_COLUMNS.some(([, key]) => nextMapping[key]));
      const needsEditor = !result.mapping || !result.preview || (!corrected && result.mapping.amountSign === "outflow-positive");
      setEditorOpen(needsEditor);
      setStale(needsEditor);
    } catch (cause) {
      if (inspectionRequest.current !== controller) return;
      setError(cause instanceof Error ? cause.message : "Inspection failed");
    } finally {
      if (inspectionRequest.current === controller) { inspectionRequest.current = null; setBusy(false); setInterpreting(false); }
    }
  }

  const discardConfirmed = () => !edited || window.confirm("Discard your changes to this statement?");

  function skipFile() {
    if (!discardConfirmed()) return;
    setEdited(false); setInspection(null); setMapping(null); setIndex(index + 1);
    void inspect(files[index + 1]);
  }

  function clearFiles() {
    inspectionRequest.current?.abort();
    inspectionRequest.current = null;
    setEdited(false); setFiles([]); setIndex(0); setInspection(null); setMapping(null); setEditorOpen(false); setStale(false); setBusy(false); setInterpreting(false); setError("");
  }

  async function run(fallback: string, action: () => Promise<void>, onError?: () => void) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : fallback); onError?.(); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!file || !mapping) return;
    await run("Import failed", async () => {
      const form = new FormData();
      form.set("file", file);
      form.set("mapping", JSON.stringify(mapping));
      const response = await fetch("/api/imports/confirm", { method: "POST", body: form, signal: AbortSignal.timeout(45_000) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Import failed");
      if (result.importId && files.length === 1) { setEdited(false); router.push(`/money/arrivals/file/${result.importId}`); return; }
      if (result.importId) setConfirmedIds(ids => [result.importId, ...ids.filter(id => id !== result.importId)]);
      await loadHistory();
      setEdited(false);
      setInspection(null);
      setMapping(null);
      if (index + 1 < files.length) {
        setIndex(index + 1);
        await inspect(files[index + 1]);
      } else {
        setFiles([]);
        setIndex(0);
      }
    });
  }

  function setRowDecision(rowNumber: number, decision?: NonNullable<ImportMapping["rowDecisions"]>[number]) {
    setMapping(current => current && ({ ...current, rowDecisions: [...(current.rowDecisions ?? []).filter(item => item.rowNumber !== rowNumber), ...(decision ? [decision] : [])] }));
    setStale(true); setRowsReviewed(false); setEdited(true);
  }

  function edit(change: Partial<ImportMapping>) {
    setMapping(current => current && ({ ...current, ...change }));
    setStale(true); setEdited(true);
  }

  async function control(item: ImportStatus, action: "cancel" | "resume") {
    await run("Retry failed", async () => {
      const key = `${item.id}:${item.run_version}:${action}`;
      if (!controlRequests.current.has(key)) controlRequests.current.set(key, crypto.randomUUID());
      const response = await fetch(`/api/imports/${item.id}/control`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, requestId: controlRequests.current.get(key) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Retry failed");
      mergeHistory([{ id: item.id, status: result.status, run_version: result.runVersion, total_rows: result.totalRows, error: null }], ++historyRequest.current);
      await loadHistory();
    });
  }

  async function showUndo(id: string) {
    setUndoId(id);
    setPreview(null);
    await run("Undo preview failed", async () => {
      const response = await fetch(`/api/imports/${id}/undo`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Undo preview failed");
      setPreview(result as UndoPreview);
    }, () => setUndoId(null));
  }

  async function confirmUndo() {
    if (!preview) return;
    await run("Undo failed", async () => {
      const response = await fetch(`/api/imports/${preview.import_id}/undo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, expectedTransactions: preview.deletable_transactions, expectedBalances: preview.deletable_balances }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Undo failed");
      const item = history.find((item) => item.id === preview.import_id);
      if (item) mergeHistory([{ id: item.id, status: "undone", run_version: item.run_version }], ++historyRequest.current);
      setUndoId(null);
      setPreview(null);
      await loadHistory();
    });
  }

  const chooseColumn = (label: string, key: keyof ImportMapping, optional = false) => (
    <label className={fieldLabel} key={key}>
      {label}
      <select className={input} value={String(mapping?.[key] ?? "")}
        onChange={(event) => edit({ [key]: event.target.value || undefined,
          ...(["accountColumn", "productColumn", "currencyColumn"].includes(key) ? { accountRoutes: undefined } : {}) })}>
        <option value="">{optional ? "None" : "Select column"}</option>
        {inspection?.headers.map((header) => <option key={header} value={header}>{header}</option>)}
      </select>
    </label>
  );

  const result = inspection?.preview;
  const sourceAmountColumn = mapping?.amountColumn ?? mapping?.debitColumn;
  const sourceAmount = sourceAmountColumn && inspection?.sample.map(row => row[sourceAmountColumn]).find(Boolean);
  const unresolved = result?.unresolvedRows ?? [];
  const decisions = mapping?.rowDecisions ?? [];
  const namesMissing = !!mapping && (mapping.accountRoutes?.length ? mapping.accountRoutes.some(route => !route.accountName.trim()) : !mapping.accountName.trim());
  const mappingReady = !!result && !stale && !!mapping?.numericConvention && (!result.timestampReviewRequired || !!mapping.timestampTimezoneConfirmed) && !namesMissing;
  const flaggedReady = !unresolved.length && (!decisions.length || rowsReviewed);
  const settled = !!inspection?.mapping?.numericConvention && (!inspection.preview?.timestampReviewRequired || !!inspection.mapping.timestampTimezoneConfirmed);
  const visibleHistory = history.filter((item) => item.status !== "undone");
  const blocked = !result || stale ? "" : !mapping?.numericConvention ? "Choose the number format" : namesMissing ? "Name every account" : !mappingReady ? "Confirm the time zone" : unresolved.length ? `${unresolved.length} ${unresolved.length === 1 ? "row needs" : "rows need"} a decision` : !flaggedReady ? "Confirm your row changes" : "";

  return <Page>
    <PageHeader path="/import" />

    <label className={`group relative flex items-center gap-4 rounded-2xl border border-dashed border-input px-5 transition-colors hover:border-foreground/40 hover:bg-muted/50 focus-within:border-foreground ${file ? "py-4" : "py-9 sm:px-8"}`}>
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-lime text-[#14161a] transition-transform group-hover:-translate-y-0.5"><FileUp className="size-5" aria-hidden="true" /></span>
      <span className="min-w-0"><span className="block text-[15px] font-semibold tracking-[-0.015em]">{file ? "Choose other statements" : "Drop your statements"}</span>
        <span className="block text-sm text-muted-foreground">CSV or Excel, several at once</span></span>
      <input className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" type="file" accept=".csv,.xlsx" multiple disabled={!hydrated || busy} aria-label="Financial statement files"
        onChange={(event) => {
          const selected = Array.from(event.target.files ?? []);
          if (!selected.length || !discardConfirmed()) { event.target.value = ""; return; }
          setEdited(false);
          setFiles(selected);
          setIndex(0);
          setInspection(null);
          if (selected[0]) void inspect(selected[0]);
          event.target.value = "";
        }} />
      {!file && <Link className={`${outlineButton} relative ml-auto bg-background max-sm:hidden`} href="/money/accounts?connect=bank#connected">Connect a bank instead</Link>}
    </label>
    {!file && <Link className={`${quietLink} mt-3 inline-block sm:hidden`} href="/money/accounts?connect=bank#connected">Connect a bank instead</Link>}

    {busy && <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />{interpreting ? `Reading ${file?.name ?? "statement"}…` : "Working…"}{interpreting && <button type="button" className={ghostButton} onClick={clearFiles}>Cancel</button>}</p>}
    {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}

    {file && inspection && <section className="mt-10 grid gap-8" aria-label="Statement review">
      <div>
        <p role="status" className="sr-only">{result ? `Statement ready to review. ${unresolved.length ? `${unresolved.length} flagged rows need a decision.` : "No flagged rows."}` : "Statement read. Choose its columns."}</p>
        <h2 ref={reviewHeading} tabIndex={-1} className="truncate text-lg font-semibold tracking-[-0.02em] outline-none" title={file.name}>{file.name}{files.length > 1 && <span className="ml-2 text-sm font-normal text-muted-foreground">{index + 1} of {files.length}</span>}</h2>
        <p className="mt-0.5 flex flex-wrap gap-x-1.5 text-sm text-muted-foreground">
          {inspection.format && <span>{inspection.format}</span>}
          {result && <>{inspection.format && <span aria-hidden="true">·</span>}<span>{result.totalRows} rows</span>
            {result.dateRange.from && <><span aria-hidden="true">·</span><span>{day(result.dateRange.from)} – {day(result.dateRange.to)}</span></>}
            <span aria-hidden="true">·</span><span>{result.currencyCode}</span>
            {!!result.pendingRows && <><span aria-hidden="true">·</span><span>{result.pendingRows} pending</span></>}
</>}
        </p>
      </div>
      {inspection.workbook && <WorkbookScopeReview key={`${index}:${file.name}:${file.lastModified}:${file.size}`} inventory={inspection.workbook.inventory} initialScope={inspection.workbookScope} busy={busy}
        onEdit={() => { setEdited(true); setMapping(null); setEditorOpen(false); setStale(false); setRowsReviewed(false); setInspection(previous => previous ? {...previous,preview:null} : null); }}
        onPreview={scope => void inspect(file, undefined, scope)} />}
      {inspection.aiError && <p className="text-sm text-muted-foreground">Moneo couldn’t read the layout. Choose the columns below.</p>}
      {inspection.previewError && <p role="alert" className="text-sm text-danger">{inspection.previewError}</p>}

      {mapping && <div className="grid items-start gap-x-3 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        {(mapping.accountRoutes?.length ? mapping.accountRoutes : [{ accountName: mapping.accountName, currencyCode: mapping.currencyCode, accountValue: undefined, productValue: undefined }]).map((route, routeIndex) => <AccountTarget key={routeIndex} currency={route.currencyCode} name={route.accountName}
          label={mapping.accountRoutes && mapping.accountRoutes.length > 1 ? [route.productValue, route.accountValue && maskAccountNumber(route.accountValue), route.currencyCode].filter(Boolean).join(" ") : "Account"}
          known={inspection.accounts?.find(account => account.accountName === route.accountName && account.currencyCode === route.currencyCode)} choices={inspection.choices ?? []}
          onName={accountName => setMapping(mapping.accountRoutes?.length ? { ...mapping, accountRoutes: mapping.accountRoutes.map((item, i) => i === routeIndex ? { ...item, accountName } : item) } : { ...mapping, accountName })} />)}
        {(editorOpen || !settled) && <label className={fieldLabel}>Number format in your file
          <select className={input} value={mapping.numericConvention ?? ""} onChange={event => edit({ numericConvention: event.target.value as ImportMapping["numericConvention"] || undefined })}>
            <option value="">Choose…</option>
            <option value="decimal-dot">1,234.56</option>
            <option value="decimal-comma">1.234,56</option>
          </select>
          {sourceAmount && <span>Your file has <span className="font-mono text-foreground">{sourceAmount}</span></span>}
        </label>}
        {result?.timestampReviewRequired && (editorOpen || !settled) && <div className="grid gap-2">
          <label className={fieldLabel}>Timezone used by the statement<input className={input} list="import-timezones" placeholder="Choose a time zone" value={mapping.timestampTimezone ?? ""} onChange={event => edit({ timestampTimezone: event.target.value, timestampTimezoneConfirmed: false })} /></label>
          <datalist id="import-timezones">{Intl.supportedValuesOf("timeZone").map(zone => <option key={zone} value={zone} />)}</datalist>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mapping.timestampTimezoneConfirmed ?? false} onChange={event => setMapping({ ...mapping, timestampTimezoneConfirmed: event.target.checked })} />This timezone matches the statement.</label>
        </div>}
      </div>}

      {result && (!!unresolved.length || !!decisions.length || !!result.excludedRows?.length) && <Section title={unresolved.length ? `${unresolved.length} ${unresolved.length === 1 ? "row needs" : "rows need"} a decision` : "Row changes"}
        action={result.acceptedRows != null && <span className="pr-2 text-[13px] text-muted-foreground">{[`${result.acceptedRows} accepted`, result.correctedRows ? `${result.correctedRows} corrected` : "", result.excludedRows?.length ? `${result.excludedRows.length} left out` : ""].filter(Boolean).join(" · ")}</span>}>
        {unresolved.map((row, rowIndex) => <SourceRowReview key={row.rowNumber} row={row} nextRow={unresolved[rowIndex + 1]?.rowNumber} mapping={mapping!} onDecision={decision => setRowDecision(decision.rowNumber, decision)} />)}
        {decisions.filter(row => row.action === "correct").map(row => <details key={row.rowNumber} className="border-t border-border py-3 text-sm"><summary className="cursor-pointer">Row {row.rowNumber} corrected</summary>
          <div className="mt-3"><SourceFields row={row.values} /></div>
          <button type="button" className={`${outlineButton} mt-3`} aria-label={`Reset review for row ${row.rowNumber}`} onClick={() => setRowDecision(row.rowNumber)}>Reset</button>
        </details>)}
        {result.excludedRows?.map(row => <details key={row.rowNumber} className="border-t border-border py-3 text-sm"><summary className="cursor-pointer">Row {row.rowNumber} left out: {row.reason}</summary>
          <div className="mt-3"><SourceFields row={row.sourceRow} /></div>
          <button type="button" className={`${outlineButton} mt-3`} aria-label={`Reset review for row ${row.rowNumber}`} onClick={() => setRowDecision(row.rowNumber)}>Reset</button>
        </details>)}
        {!!decisions.length && <label className="flex items-center gap-2 border-t border-border pt-3 text-sm"><input type="checkbox" checked={rowsReviewed} onChange={event => setRowsReviewed(event.target.checked)} />I checked these against the original file.</label>}
      </Section>}

      {editorOpen && mapping && <Section title="Columns">
        <div tabIndex={0} role="region" aria-label="First rows of your file" className="overflow-x-auto rounded-xl bg-muted/60"><table className="w-full text-left text-[13px] [&_td]:max-w-64 [&_td]:truncate [&_td]:px-3 [&_td]:py-1.5 [&_th]:whitespace-nowrap [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium [&_th]:text-muted-foreground"><thead><tr>{inspection.headers.map((header) => <th key={header} title={header}>{header}</th>)}</tr></thead><tbody>
          {inspection.sample.slice(0, 3).map((row, i) => <tr className="border-t border-border" key={i}>{inspection.headers.map((header) => <td key={header} title={row[header]}>{row[header]}</td>)}</tr>)}
        </tbody></table></div>
        <fieldset className="mt-5 grid gap-3"><legend className="sr-only">How does your file show amounts?</legend>
          <div className="flex flex-wrap gap-2">
            <label className={chip(!splitAmounts)}><input type="radio" className={chipInput} name="amount-layout" checked={!splitAmounts} onChange={() => { setSplitAmounts(false); edit({ debitColumn: undefined, creditColumn: undefined }); }} />One amount column</label>
            <label className={chip(splitAmounts)}><input type="radio" className={chipInput} name="amount-layout" checked={splitAmounts} onChange={() => { setSplitAmounts(true); edit({ amountColumn: undefined }); }} />Money out and money in</label>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 lg:grid-cols-3">
            {chooseColumn("Date", "dateColumn")}
            <label className={fieldLabel}>Date format<select className={input} value={mapping.dateFormat} onChange={(e) => edit({ dateFormat: e.target.value as ImportMapping["dateFormat"] })}><option value="iso">YYYY-MM-DD</option><option value="dmy">DD/MM/YYYY</option><option value="mdy">MM/DD/YYYY</option></select></label>
            {chooseColumn("Description", "descriptionColumn")}
            {splitAmounts ? <>{chooseColumn("Money out", "debitColumn")}{chooseColumn("Money in", "creditColumn")}</> : <>
              {chooseColumn("Amount", "amountColumn")}
              <label className={fieldLabel}>Amount signs<select className={input} value={mapping.amountSign} onChange={(e) => edit({ amountSign: e.target.value as ImportMapping["amountSign"] })}><option value="signed">A purchase is -12.50</option><option value="outflow-positive">A purchase is 12.50</option></select></label>
            </>}
            <label className={fieldLabel}>Currency code<input className={input} maxLength={3} value={mapping.currencyCode} onChange={(e) => edit({ currencyCode: e.target.value.toUpperCase() })} /></label>
          </div>
        </fieldset>
        <details className="mt-4" open={moreColumnsOpen} onToggle={event => setMoreColumnsOpen(event.currentTarget.open)}>
          <summary className={`cursor-pointer ${quietLink}`}>More columns</summary>
          <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-4 lg:grid-cols-3">{MORE_COLUMNS.map(([label, key]) => chooseColumn(label, key, true))}</div>
        </details>
      </Section>}

      {result && <Section title="Preview" action={!editorOpen && <button type="button" className={ghostButton} onClick={() => setEditorOpen(true)}>Edit columns</button>}>
        <ol className={stale ? "opacity-50" : ""}>
          {result.examples.slice(0, 5).map((row, i) => <li key={i} className={listRow}>
            <span className="w-24 shrink-0 text-[13px] tabular-nums text-muted-foreground">{day(row.postedOn)}</span>
            <span className="min-w-0 flex-1"><span title={row.description} className="block truncate font-medium">{row.description}</span>
              {(row.merchant || row.category) && <span className="block truncate text-[13px] text-muted-foreground">{[row.merchant, row.category].filter(Boolean).join(" · ")}</span>}</span>
            {row.status && row.status !== "posted" && <span className="rounded-full bg-muted px-2 py-0.5 text-xs capitalize">{row.status}</span>}
            <span className="shrink-0 font-medium tabular-nums">{formatMinor(row.amountMinor, row.currencyCode)}</span>
          </li>)}
        </ol>
        {result.totalRows > Math.min(result.examples.length, 5) && <p className="mt-1 text-[13px] text-muted-foreground">and {result.totalRows - Math.min(result.examples.length, 5)} more</p>}
      </Section>}

      <div className="sticky bottom-shelf z-10 -mx-5 flex flex-wrap items-center gap-2 border-t border-border bg-background/95 px-5 py-3 backdrop-blur sm:mx-0 sm:px-0">
        {result && !stale && <button type="button" className={primaryButton} disabled={busy || !mappingReady || !flaggedReady} onClick={() => void confirm()}>Import {result.acceptedRows ?? result.totalRows} rows</button>}
        {mapping && (editorOpen || stale) && <button type="button" className={stale ? primaryButton : outlineButton} disabled={busy} onClick={() => void inspect(file, mapping)}>Update preview</button>}
        {index + 1 < files.length && <button type="button" className={outlineButton} disabled={busy} title={`Next: ${files.slice(index + 1).map(item => item.name).join(", ")}`} onClick={skipFile}>Skip this file</button>}
        <button type="button" className={ghostButton} onClick={() => { if (discardConfirmed()) clearFiles(); }}>{files.length > 1 ? "Cancel all" : "Cancel"}</button>
        {blocked && <p className="text-sm text-muted-foreground">{blocked}</p>}
      </div>
    </section>}

    <section id="import-history" className="mt-10 scroll-mt-6" aria-label="Import history">
      {historyState === "failed" && <div className="flex items-center gap-3"><p role="alert" className="text-sm text-danger">{HISTORY_UNAVAILABLE}</p><button type="button" className={outlineButton} onClick={() => void loadHistory()}>Reload history</button></div>}
      {historyState === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading imports…</p>}
      {historyState === "loaded" && !visibleHistory.length && <Empty>No imports yet.</Empty>}
      {visibleHistory.length > 0 && <h2 className="mb-2 text-[15px] font-semibold tracking-[-0.015em]">Past imports</h2>}
        {visibleHistory.map((item) => {
          const processed = Math.min(item.new_rows + item.matched_rows + item.review_rows + item.rejected_rows, item.total_rows);
          const waiting = item.review_rows + (item.classification_review_rows ?? 0);
          const recent = confirmedIds.includes(item.id);
          return <article key={item.id} id={item.id} className="group scroll-mt-20 target:[&>div]:bg-muted">
            <div className={`${listRow} relative`}>
              <Link href={waiting || item.status === "failed" ? `/import/${item.id}/review` : `/money/arrivals/file/${item.id}`} className="min-w-0 flex-1 after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-brand" title={item.filename}>
                <span className={`block truncate ${item.new_rows || waiting || item.status !== "completed" ? "font-medium" : "text-muted-foreground"}`}>{statementName(item.filename)}</span>
                <span className="block text-[13px] text-muted-foreground">{active(item.status) ? item.status === "queued" ? "Waiting to start" : `${processed} of ${item.total_rows}` : outcome(item)}<span className="sm:hidden"> · {dayLabel(item.created_at)}</span></span>
              </Link>
              {waiting > 0 && !active(item.status) && <span className="rounded-full bg-lime px-2 py-0.5 text-xs font-medium text-[#14161a]">{waiting} to review</span>}
              <span role="status" className={item.status === "completed" ? "sr-only" : `flex items-center gap-1.5 text-[13px] capitalize ${item.status === "failed" ? "text-danger" : "text-muted-foreground"}`}>
                {active(item.status) ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : item.status === "failed" ? <CircleAlert className="size-3.5" aria-hidden="true" /> : item.status === "canceled" ? <CirclePause className="size-3.5" aria-hidden="true" /> : null}{item.status}</span>
              <span className={`relative flex items-center ${recent || item.status !== "completed" ? "" : "lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100"}`}>
                <Link className={iconButton} href={`/money/organization?import=${item.id}`} aria-label={`Organize ${item.filename}`} title="Organize"><Sparkles className="size-4" aria-hidden="true" /></Link>
                {active(item.status) && <button className={iconButton} type="button" disabled={busy} aria-label="Stop import" title="Stop" onClick={() => void control(item, "cancel")}><Square className="size-3.5 fill-current" aria-hidden="true" /></button>}
                {["failed", "canceled"].includes(item.status) && <button className={iconButton} type="button" disabled={busy} aria-label={item.status === "canceled" ? "Resume import" : "Retry"} title={item.status === "canceled" ? "Resume" : "Retry"} onClick={() => void control(item, "resume")}><Play className="size-4" aria-hidden="true" /></button>}
                {item.status === "completed" && <button className={iconButton} type="button" disabled={busy} aria-label="Undo import" title="Undo import" onClick={() => void showUndo(item.id)}><Undo2 className="size-4" aria-hidden="true" /></button>}
              </span>
              <time dateTime={item.created_at} className="w-32 shrink-0 text-right text-[13px] tabular-nums text-muted-foreground max-sm:hidden">{dayLabel(item.created_at)} {new Date(item.created_at).toLocaleTimeString(undefined, { timeStyle: "short" })}</time>
            </div>
            {active(item.status) && <progress className="mb-2 block h-1 w-full overflow-hidden rounded-full accent-foreground" aria-label={`Progress for ${item.filename}`} max={Math.max(item.total_rows, 1)} value={processed} />}
            {item.error && <p className="pb-2 text-sm text-danger">{item.error}</p>}
            {undoId === item.id && preview && <div className="mb-3 mt-1 grid gap-3 rounded-xl bg-muted p-4 text-sm">
              <p>{preview.blockers.length ? "This import can’t be undone yet." : `Removes ${preview.deletable_transactions} transactions${preview.deletable_balances ? ` and ${preview.deletable_balances} balances` : ""}. The file is kept.`}</p>
              {preview.blockers.length > 0 && <ul className="list-disc pl-5 text-muted-foreground">{preview.blockers.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
              <div className="flex flex-wrap gap-2">
                {!preview.blockers.length && <button type="button" className={primaryButton} disabled={busy} onClick={() => void confirmUndo()}>Undo import of {preview.deletable_transactions}</button>}
                <button type="button" className={ghostButton} disabled={busy} onClick={() => { setUndoId(null); setPreview(null); }}>{preview.blockers.length ? "Close" : "Keep"}</button>
              </div>
            </div>}
          </article>;
        })}
    </section>
  </Page>;
}
