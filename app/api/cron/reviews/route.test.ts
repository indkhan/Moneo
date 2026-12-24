import { afterEach, expect, it, vi } from "vitest";
import { serviceDb } from "@/lib/service-db";
import { recoverFinancialReviews } from "@/lib/finance/start-review";
import { GET } from "./route";
vi.mock("@/lib/service-db", async original => ({ ...await original<object>(), serviceDb: vi.fn(() => ({})) }));
vi.mock("@/lib/finance/start-review", () => ({ recoverFinancialReviews: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("rejects unauthorized reconciliation before accessing service data", async () => {
  vi.stubEnv("CRON_SECRET", "synthetic");
  expect((await GET(new Request("http://localhost/api/cron/reviews"))).status).toBe(401);
  expect(serviceDb).not.toHaveBeenCalled();
});
it("reports partial recovery errors for cron monitoring", async () => {
  vi.stubEnv("CRON_SECRET", "synthetic"); vi.stubEnv("DATABASE_URL", "synthetic");
  vi.mocked(recoverFinancialReviews).mockResolvedValue({ scanned: 2, recovered: 1, errors: 1, remaining: 0 });
  const response = await GET(new Request("http://localhost/api/cron/reviews", { headers: { authorization: "Bearer synthetic" } }));
  expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ recovered: 1, errors: 1 });
});
