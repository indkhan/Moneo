import { hasDatabase, qaMockAi } from "@/lib/env";
import { serviceKey } from "@/lib/service-keys";

export async function GET() {
  return Response.json({
    ok: true,
    ...(qaMockAi() && { qaMockAi: true }),
    database: hasDatabase(),
    openai: Boolean(await serviceKey("openai_api_key")),
    openrouter: Boolean(await serviceKey("openrouter_api_key")),
  });
}
