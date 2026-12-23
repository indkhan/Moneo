import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

if (!existsSync(".env.qa")) throw new Error("No .env.qa: run `npm run setup -- --qa` first.");
const qa = parseEnv(readFileSync(".env.qa", "utf8"));
const names = file => existsSync(file) ? [...readFileSync(file, "utf8").matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map(match => match[1]) : [];
const blank = Object.fromEntries([...names(".env.example"), ...names(".env")].map(name => [name, ""]));
const port = process.env.QA_PORT ?? "3100";
if (!/^\d+$/.test(port) || port === "3000") throw new Error("QA_PORT must be a free port other than 3000, which is the owner's app.");
const paid = process.env.E2E_REAL_AI === "1" ? {} : { OPENAI_API_KEY: "sk-qa-placeholder-not-a-real-key", OPENROUTER_API_KEY: "" };
const bankPort = String(Number(port) + 44);
const mockAi = process.argv.includes("--mock-ai");
if (mockAi && process.env.E2E_REAL_AI === "1") throw new Error("--mock-ai cannot be combined with E2E_REAL_AI=1.");
const env = {
  ...process.env, ...blank, ...qa, ...paid,
  ENABLE_BANKING_APP_ID: "qa-fake-banks", ENABLE_BANKING_API_URL: `http://127.0.0.1:${bankPort}`,
  ENABLE_BANKING_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }),
  MONEO_QA_MOCK_AI: mockAi ? "1" : "",
  DATABASE_URL: qa.DATABASE_URL ?? qa.SUPABASE_DB_URL, MONEO_FILES_DIR: ".qa/files", MONEO_OWNER_EMAIL: "nobody@example.invalid",
  PORT: port, NEXT_PUBLIC_APP_URL: `http://localhost:${port}`, WORKFLOW_LOCAL_BASE_URL: `http://127.0.0.1:${port}`, NEXT_DIST_DIR: ".next-qa",
};
const next = "node_modules/next/dist/bin/next";
const production = process.argv.includes("--production");
if (production) execFileSync(process.execPath, [next, "build"], { env, stdio: "inherit" });
const banks = spawn(process.execPath, ["e2e/mocks/bank.mjs"], { env: { ...env, BANK_MOCK_PORT: bankPort, BANK_MOCK_RETURN: `http://localhost:${port}` }, stdio: "inherit" });
const server = spawn(process.execPath, [next, production ? "start" : "dev", "-H", "127.0.0.1", "-p", port], { env, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", code => { banks.kill(); process.exit(code ?? 0); });
