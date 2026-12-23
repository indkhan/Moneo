import { isDesktopRuntime, isSetupVariableSet } from "@/lib/env";
const ITEMS = [
  ["Database access", ["DATABASE_URL"]],
  ["Owner", ["MONEO_OWNER_EMAIL"]],
  ["Encryption", ["BANK_TOKEN_ENCRYPTION_KEY"]],
  ["Background jobs", ["CRON_SECRET"]],
] as const;

export function SetupSecrets() {
  const missing = ITEMS.filter(([, keys]) => !keys.every(key => isSetupVariableSet(key))).map(([label]) => label);
  if (!missing.length) return null;
  return <p role="alert" className="text-sm text-warning">
    Setup is incomplete: {missing.join(", ")}. {isDesktopRuntime() ? "Quit Moneo and open it again." : <>Run <code className="rounded bg-muted px-1">npm run setup</code> again.</>}
  </p>;
}

export function SetupChecks() {
  return ITEMS.map(([label, keys]) => <HealthRow key={label} name={label} ok={keys.every(key => isSetupVariableSet(key))} state={keys.every(key => isSetupVariableSet(key)) ? "Set up" : "Missing"} />);
}

export function HealthRow({ name, state, ok }: { name: string; state: string; ok: boolean }) {
  return <li className="flex min-h-9 items-center gap-3"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${ok ? "bg-success" : "bg-danger"}`} /><span className="min-w-0 flex-1 truncate">{name}</span><span className={`max-w-3/5 text-right text-[13px] tabular-nums ${ok ? "text-muted-foreground" : "text-danger"}`}>{state}</span></li>;
}
