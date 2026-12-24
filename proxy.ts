import { NextResponse, type NextRequest } from "next/server";
import { isOwn } from "@/lib/mcp/address";
import { TEST_HEADER, TEST_SESSION_COOKIE } from "@/lib/test-session";

const READS = new Set(["GET", "HEAD", "OPTIONS"]);
const FOR_AGENTS = /^\/(?:api\/mcp|\.well-known\/oauth-[a-z-]+)(?:\/|$)/;

function fromOwnDevice(headers: Headers) {
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "";
  try { return isOwn(new URL(`http://${host.toLowerCase()}`).hostname); } catch { return false; }
}

export function proxy(request: NextRequest) {
  if (request.headers.has("tailscale-funnel-request") || !fromOwnDevice(request.headers)) return new NextResponse("Moneo is private to your own devices.", { status: 403 });
  if (FOR_AGENTS.test(request.nextUrl.pathname)) return NextResponse.next();
  if (request.headers.get("sec-fetch-site") === "cross-site" && !READS.has(request.method)) return new NextResponse("Another website cannot change Moneo.", { status: 403 });
  if (request.headers.has(TEST_HEADER) && !request.cookies.has(TEST_SESSION_COOKIE)) return new NextResponse("Browser tests need a QA session.", { status: 401 });
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!\\.well-known/workflow/|artifact-lib/|_next/static|_next/image|favicon.ico|sw.js|offline.html|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
    { source: "/.well-known/workflow/:path*", has: [{ type: "header", key: "tailscale-funnel-request" }] },
    { source: "/.well-known/workflow/:path*", missing: [{ type: "host", value: "(localhost|127\\.0\\.0\\.1)" }] },
  ],
};
