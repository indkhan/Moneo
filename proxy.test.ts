import { expect, it } from "vitest";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { proxy, config } from "./proxy";

const ask = (url: string, headers: Record<string, string> = {}, method = "GET") => proxy(new NextRequest(url, { method, headers: { host: new URL(url).host, ...headers } })).status;
const matches = (url: string, headers: Record<string, string>) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: `http://${headers.host}${url}`, headers });

it("answers this computer and the owner's Tailscale devices, and nobody else", () => {
  expect(ask("http://localhost/plan")).toBe(200);
  expect(ask("http://127.0.0.1:47300/plan")).toBe(200);
  expect(ask("http://localhost/plan", { "x-forwarded-host": "pc.example.ts.net" })).toBe(200);
  expect(ask("http://rebound.example.com/plan")).toBe(403);
  expect(ask("http://192.168.1.20/plan")).toBe(403);
  expect(ask("https://pc.example.ts.net/plan", { "tailscale-funnel-request": "?1" })).toBe(403);
});

it("refuses a change sent by another website, but lets a bank or sign-in page lead back", () => {
  expect(ask("http://localhost/api/imports/confirm", { "sec-fetch-site": "cross-site" }, "POST")).toBe(403);
  expect(ask("http://localhost/api/imports/confirm", { "sec-fetch-site": "same-origin" }, "POST")).toBe(200);
  expect(ask("http://localhost/api/bank/callback", { "sec-fetch-site": "cross-site" })).toBe(200);
});

it("never opens the owner's data to a browser test without a QA session", () => {
  expect(ask("http://localhost/plan", { "x-moneo-test": "1" })).toBe(401);
  expect(ask("http://localhost/plan", { "x-moneo-test": "1", cookie: "moneo-test-session=x" })).toBe(200);
});

it("lets this computer's Workflow requests through unchecked and checks everyone else's", () => {
  for (const url of ["/.well-known/workflow/v1/flow", "/.well-known/workflow/v1/step", "/.well-known/workflow/v1/webhook/token"]) {
    expect(matches(url, { host: "localhost" })).toBe(false);
    expect(matches(url, { host: "localhost", "tailscale-funnel-request": "?1" })).toBe(true);
    expect(matches(url, { host: "rebound.example.com" })).toBe(true);
  }
});
