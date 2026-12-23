import { describe, expect, it } from "vitest";
import { z } from "zod";
import { POST as consent } from "@/app/mcp/authorize/decision/route";
import { serverOrigin, trustedOrigin } from "@/lib/mcp/address";
import { allowedRedirect, isPublicAddress, redirectMatches } from "@/lib/mcp/clients";
import { mayUse } from "@/lib/mcp/registry";
import { MCP_TOOLS } from "@/lib/mcp/tools";

describe("addresses an agent may use", () => {
  it("answers only at this computer's own names and the owner's Tailscale devices", () => {
    expect(serverOrigin(new Headers({ host: "localhost:47300" }))).toBe("http://localhost:47300");
    expect(serverOrigin(new Headers({ host: "laptop.tail1.ts.net" }))).toBe("https://laptop.tail1.ts.net");
    for (const host of ["evil.example", "localhost.evil.example", "evil.example:47300", "", "127.0.0.1.nip.io"]) expect(serverOrigin(new Headers({ host }))).toBeNull();
    expect(serverOrigin(new Headers({ host: "evil.example", "x-forwarded-host": "localhost:47300" }))).toBeNull();
  });

  it("refuses a page on another site", () => {
    expect(trustedOrigin(new Headers({ host: "localhost:47300", origin: "https://evil.example" }))).toBeNull();
    expect(trustedOrigin(new Headers({ host: "localhost:47300", origin: "null" }))).toBeNull();
    expect(trustedOrigin(new Headers({ host: "localhost:47300" }))).toBe("http://localhost:47300");
  });

  it("takes consent only from Moneo's own page, not from another local app or a request without an origin", async () => {
    for (const headers of [{}, { origin: "http://localhost:9999" }, { origin: "https://evil.example" }]) {
      const response = await consent(new Request("http://localhost:47300/mcp/authorize/decision", { method: "POST", headers: { host: "localhost:47300", ...headers } as Record<string, string>, body: "decision=allow" }));
      expect(response.status).toBe(403);
    }
  });
});

describe("where an app may return", () => {
  it("allows https and this computer only", () => {
    expect(["https://app.example/cb", "http://127.0.0.1:1234/cb"].map(allowedRedirect)).toEqual([true, true]);
    expect(["http://app.example/cb", "javascript:alert(1)", "https://user@app.example/cb", "https://app.example/cb#x"].map(allowedRedirect)).toEqual([false, false, false, false]);
  });

  it("matches the registered address, letting only the port differ on this computer", () => {
    const client = { id: "c", name: "c", host: null, redirectUris: ["http://127.0.0.1:1/cb", "https://app.example/cb"] };
    expect(redirectMatches(client, "http://127.0.0.1:5555/cb")).toBe(true);
    expect(redirectMatches(client, "http://127.0.0.1:5555/other")).toBe(false);
    expect(redirectMatches(client, "https://app.example:444/cb")).toBe(false);
    expect(redirectMatches(client, "https://app.example/cb/extra")).toBe(false);
  });

  it("never fetches an app's details from a private address", () => {
    expect(["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "::ffff:127.0.0.1"].filter(isPublicAddress)).toEqual([]);
    expect(isPublicAddress("93.184.216.34")).toBe(true);
  });
});

describe("tools for agents", () => {
  it("lets no tool place or cancel an order directly", () => {
    const tools = Object.entries(MCP_TOOLS).filter(([name]) => /order|cancel|trade/.test(name));
    expect(tools.map(([name, tool]) => [name, tool?.kind]).sort()).toEqual([["investments_prepare_cancel", "card"], ["investments_prepare_order", "card"]]);
  });

  it("only points agents to tools that exist", () => {
    const areas = new Set(Object.keys(MCP_TOOLS).map(name => name.split("_")[0]));
    const text = Object.values(MCP_TOOLS).flatMap(tool => tool ? [typeof tool.description === "string" ? tool.description : tool.description(["accounts", "transactions", "imports", "planning"]), JSON.stringify(z.toJSONSchema(tool.input, { io: "input", unrepresentable: "any" }))] : []).join(" ");
    const named = [...text.matchAll(/(?<=\b(?:with|use|from|see|by|Use|See) )[a-z]+(?:_[a-zA-Z]+)+/g)].map(([name]) => name).filter(name => areas.has(name.split("_")[0]));
    expect(named.length).toBeGreaterThan(5);
    expect([...new Set(named)].filter(name => !MCP_TOOLS[name])).toEqual([]);
  });

  it("lets no tool confirm a payback, or change what the owner shares with AI, their models or their keys", () => {
    const fields = Object.entries(MCP_TOOLS).flatMap(([name, tool]) => tool && tool.kind !== "read" ? [name, ...Object.keys(tool.input.shape)] : []);
    expect(fields.filter(field => /payback|repayment|allocat|scopes|model|secret|token|password|api_key/.test(field))).toEqual([]);
  });

  it("offers nothing that changes data to a connection that may only read", () => {
    const all = ["accounts", "transactions", "imports", "planning", "home"] as never[];
    const kinds = new Set(Object.values(MCP_TOOLS).filter(tool => tool && mayUse(tool, "read", all)).map(tool => tool?.kind));
    expect([...kinds]).toEqual(["read"]);
  });
});
