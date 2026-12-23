import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { control, fieldLabel, outlineButton, primaryButton } from "@/components/form-styles";
import { Empty, Page, PageHeader } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { ACCESS_HINT, ACCESS_LABEL, ACCESS_LEVELS } from "@/lib/mcp/access";
import { serverOrigin } from "@/lib/mcp/address";
import { authorizeFields, readAuthorization } from "@/lib/mcp/authorize";
import { WRONG_ADDRESS } from "@/lib/mcp/http";

export const metadata = { title: "Connect an app" };

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [query, requestHeaders] = await Promise.all([searchParams, headers(), requireWorkspace()]);
  const fields = authorizeFields(name => query[name]), origin = serverOrigin(requestHeaders);
  const outcome = origin ? await readAuthorization(fields, origin) : { problem: WRONG_ADDRESS };
  if ("redirect" in outcome) redirect(outcome.redirect);
  if ("problem" in outcome) return <Page width="max-w-lg"><PageHeader path="/settings" title="Connect an app" /><Empty>{outcome.problem}</Empty></Page>;
  const { client, returnsTo, onThisComputer, asked } = outcome.ask;
  return <Page width="max-w-lg">
    <PageHeader path="/settings" title={`Connect ${client.name}?`} />
    <form method="post" action="/mcp/authorize/decision" className="grid gap-6">
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <dl className="grid gap-1 text-sm">
        {client.host && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">From</dt><dd className="break-all">{client.host}</dd></div>}
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Returns to</dt><dd className="break-all">{returnsTo}</dd></div>
      </dl>
      <fieldset className="grid gap-2"><legend className="sr-only">Access</legend>{ACCESS_LEVELS.map(access =>
        <label key={access} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-border bg-card px-4 text-sm has-checked:border-foreground">
          <input type="radio" name="access" value={access} defaultChecked={access === (asked ?? "suggest")} className="size-4 accent-foreground" />
          <span><span className="block font-medium">{ACCESS_LABEL[access]}</span><span className="text-muted-foreground">{ACCESS_HINT[access]}</span></span>
        </label>)}</fieldset>
      <label className={fieldLabel}>Name<input name="name" defaultValue={client.name} required maxLength={80} autoComplete="off" className={control} /></label>
      <p className="text-sm text-muted-foreground">{onThisComputer ? "Only continue if you just started this from an app on this computer. " : ""}What it reads leaves Moneo with that app.</p>
      <div className="flex gap-2"><button name="decision" value="allow" className={primaryButton}>Connect</button><button name="decision" value="deny" formNoValidate className={outlineButton}>Cancel</button></div>
    </form>
  </Page>;
}
