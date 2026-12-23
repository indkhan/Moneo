import { cookies } from "next/headers";
import { SAFE_COOKIE } from "@/lib/customize/store";

export async function GET(request: Request) {
  const jar = await cookies();
  if (new URL(request.url).searchParams.has("off")) jar.delete(SAFE_COOKIE);
  else jar.set(SAFE_COOKIE, "1", { path: "/", sameSite: "lax", httpOnly: true });
  return new Response(null, { status: 303, headers: { Location: "/", "Cache-Control": "no-store" } });
}
