import { SafeForm } from "@/components/safe-form";
import { primaryButton } from "@/components/form-styles";
import { resolveRepeatsSafely } from "./repeats-action";

export function ResolveRepeats({ count }: { count: number }) {
  return <SafeForm action={resolveRepeatsSafely} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 px-5 py-4 text-sm">
    <p><span className="font-medium">{count} {count === 1 ? "row is a repeat" : "rows are repeats"}</span> <span className="text-muted-foreground">of what you already have</span></p>
    <button className={primaryButton}>Leave {count === 1 ? "it" : "them"} out</button>
  </SafeForm>;
}
