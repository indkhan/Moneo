export const segmentedGroup = "inline-flex rounded-lg border border-border p-0.5";
export const segment = (on: boolean) => `inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs disabled:opacity-60 ${on ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`;
