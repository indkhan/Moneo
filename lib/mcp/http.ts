import "server-only";
import { logError } from "@/lib/log";
import { trustedOrigin } from "./address";

export const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" };
export const refused = (status: number, error: string, description: string, headers: Record<string, string> = {}) => Response.json({ error, error_description: description }, { status, headers: { ...NO_STORE, ...headers } });

export const WRONG_ADDRESS = "Moneo answers only at its own address";

export async function readSmallBody(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null;
  const chunks: Uint8Array[] = [], reader = request.body?.getReader();
  let size = 0;
  for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
    size += part.value.byteLength;
    if (size > max) { await reader?.cancel(); return null; }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const MAX_FORM = 16_384;

export function oauthForm(event: string, answer: (form: URLSearchParams, origin: string) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    const origin = trustedOrigin(request.headers);
    if (!origin) return refused(403, "access_denied", WRONG_ADDRESS);
    if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return refused(415, "invalid_request", "Send form-encoded fields");
    try {
      const body = await readSmallBody(request, MAX_FORM);
      return body === null ? refused(413, "invalid_request", "This request is too large") : await answer(new URLSearchParams(body), origin);
    } catch (cause) {
      logError("server", event, "agent connection request failed", cause);
      return refused(500, "server_error", "Moneo could not answer. Try again");
    }
  };
}
