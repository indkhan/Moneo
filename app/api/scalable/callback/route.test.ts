import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requireWorkspace } from "@/lib/auth";
import { encryptToken } from "@/lib/bank/enable-banking";
import { exchangeCode, ScalableError } from "@/lib/scalable/client";
import { syncScalable } from "@/lib/scalable/sync";
import { serviceDb } from "@/lib/service-db";
import { GET } from "./route";

vi.mock("@/lib/auth", () => ({ requireWorkspace: vi.fn() }));
vi.mock("@/lib/scalable/sync", () => ({ syncScalable: vi.fn() }));
vi.mock("@/lib/scalable/client", async original => ({ ...await original<typeof import("@/lib/scalable/client")>(), exchangeCode: vi.fn() }));
vi.mock("@/lib/service-db", async original => ({ ...await original<typeof import("@/lib/service-db")>(), serviceDb: vi.fn() }));

const state = "6f1c1f8e-4c39-4b55-8a3e-0c7a9d1b2c3d", id = "0b8f6c1e-2d3a-4e5f-9a8b-7c6d5e4f3a2b";
const updates: Record<string, unknown>[] = [], deletes: unknown[][][] = [];

beforeEach(() => {
  vi.stubEnv("BANK_TOKEN_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  updates.length = 0; deletes.length = 0;
  vi.mocked(requireWorkspace).mockResolvedValue({ workspace: { id: "ws-1" } } as never);
  const pending = { id, client_id: "client", redirect_uri: "http://localhost:3000/api/scalable/callback", pkce_verifier_encrypted: encryptToken("verifier", id), created_at: new Date().toISOString() };
  const query = () => {
    const filters: unknown[][] = [];
    const builder = {
      select: () => builder, in: () => builder, neq: () => builder,
      eq: (...args: unknown[]) => { filters.push(args); return builder; },
      maybeSingle: async () => ({ data: pending, error: null }), single: async () => ({ data: { id }, error: null }),
      update: (values: Record<string, unknown>) => { updates.push(values); return builder; },
      delete: () => { deletes.push(filters); return builder; },
      then: (resolve: (value: unknown) => void) => resolve({ error: null }),
    };
    return builder;
  };
  vi.mocked(serviceDb).mockReturnValue({ from: query } as never);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const callback = async (query: string) => (await GET(new Request(`http://localhost:3000/api/scalable/callback?state=${state}&${query}`))).headers.get("location");

it("logs why a Scalable login failed and keeps no connection that never worked", async () => {
  vi.mocked(exchangeCode).mockRejectedValueOnce(new ScalableError("Scalable returned 403 (access_denied)", 403));
  expect(await callback("code=c")).toContain("scalable=error");
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining("Scalable returned 403 (access_denied)"));
  expect(await callback("error=access_denied")).toContain("scalable=error");
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining("Scalable returned access_denied"));
  expect(updates).toEqual([]);
  expect(deletes).toEqual([[["id", id], ["status", "pending"]], [["id", id], ["status", "pending"]]]);
});

it("keeps a login that worked when the first sync fails, so syncing again needs no second sign-in", async () => {
  vi.mocked(exchangeCode).mockResolvedValueOnce({ accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 60_000 });
  vi.mocked(syncScalable).mockRejectedValueOnce(new ScalableError("Scalable tool get_portfolio_holdings failed", 502, false, true));
  expect(await callback("code=c")).toContain("scalable=connected");
  expect(updates[0]).toMatchObject({ status: "active" });
  expect(deletes).toEqual([]);
});
