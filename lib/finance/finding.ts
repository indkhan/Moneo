type Row = { id: string; date: string; description: string; amountMinor: string; currency: string };
export type Evidence = { facts: { label: string; value: string }[]; transactions: Row[]; links: { label: string; href: string }[] };
type Idea<Kind, Payload> = { kind: Kind; conflictKey: string; title: string; detail: string; evidence: Evidence; payload: Payload; confidence: number };
export type Finding = Idea<"finding", { severity: "high" | "medium" | "low"; transactionIds: string[] }>;
export type LimitIdea = Idea<"budget", { categoryId: string; currencyCode: string; limitMinor: string }>;
