import Link from "next/link";

export function ReviewVerification({ evidence, from }: { evidence: unknown; from?: string }) {
  const verification = evidence && typeof evidence === "object" && "verification" in evidence ? evidence.verification : null;
  const verified = verification && typeof verification === "object" && "version" in verification && verification.version === 1
    && "method" in verification && verification.method === "structured-evidence-v1"
    && "receiptIds" in verification && Array.isArray(verification.receiptIds) && verification.receiptIds.length > 0;
  const receipts = verified ? [...new Set(verification.receiptIds as string[])] : [];
  return <div className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground"><p role="status">{verified ? "Figures checked against your records" : "Written before figures were checked"}</p>
    {receipts.map((id, index) => <Link key={id} aria-label={`Record ${index + 1}`} className="grid min-w-6 place-items-center rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums hover:text-foreground" href={`/ai/evidence/${id}${from ? `?${new URLSearchParams({ from })}` : ""}`}>{index + 1}</Link>)}
  </div>;
}
