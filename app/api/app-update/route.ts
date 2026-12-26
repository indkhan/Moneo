import { cookies } from "next/headers";
import { availableUpdate, UPDATE_CHECKS_COOKIE } from "@/lib/app-update";
import { withWorkspace } from "@/lib/cron";

export const GET = withWorkspace(async () => {
  const enabled = (await cookies()).get(UPDATE_CHECKS_COOKIE)?.value === "1";
  return Response.json({ update: enabled ? await availableUpdate() : null }, { headers: { "cache-control": "no-store" } });
});
