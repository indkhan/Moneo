import { createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";

const ENV = ".env.qa";
if (!existsSync(ENV)) throw new Error("No .env.qa: run `npm run setup -- --qa` first.");
process.loadEnvFile(ENV);
const statePath = "e2e/.auth.json", session = "moneo-test-session";
const db = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
const email = process.env.E2E_USER_EMAIL || `qa-${Date.now()}@example.test`;
const find = async () => (await db`select id, raw_user_meta_data->>'qa_test' as qa from auth.users where email = ${email}`)[0];

try {
  if (process.argv.includes("--reset")) {
    const user = await find();
    if (user?.qa !== "e2e-auth") throw new Error("Refusing to reset a user not created by this script; run npm run qa:auth first");
    await db.begin(async tx => {
      await tx`select set_config('request.jwt.claim.sub', ${user.id}, true)`;
      await tx`select public.reset_workspace()`;
    });
    console.log("Emptied the QA user's workspace");
  } else {
    if (!await find()) await db`insert into auth.users(id, email, raw_user_meta_data) values(${randomUUID()}, ${email}, ${db.json({ qa_test: "e2e-auth" })})`;
    if (!process.env.E2E_USER_EMAIL) {
      const text = readFileSync(ENV, "utf8"), line = `E2E_USER_EMAIL=${email}`;
      const next = /^E2E_USER_EMAIL=.*$/m.test(text) ? text.replace(/^E2E_USER_EMAIL=.*$/m, line) : `${text.trimEnd()}\n${line}\n`;
      writeFileSync(ENV, next);
      writeFileSync(join(homedir(), ".moneo", "qa.env"), next);
    }
    const { id } = await find();
    const value = `${id}.${createHmac("sha256", process.env.CRON_SECRET).update(`session:${id}`).digest("base64url")}`;
    const { hostname } = new URL(process.env.E2E_BASE_URL ?? "http://localhost:3100");
    const expires = Math.floor(Date.now() / 1000) + 400 * 86_400;
    writeFileSync(statePath, JSON.stringify({ cookies: [{ name: session, value, domain: hostname, path: "/", expires, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] }, null, 2));
    console.log(`Saved ${statePath} for ${email}`);
  }
} finally {
  await db.end();
}
