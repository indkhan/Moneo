import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import postgres from "postgres";

const qa = process.argv.includes("--qa");
const ENV = qa ? ".env.qa" : ".env";
const SHARED_QA = join(homedir(), ".moneo", "qa.env");
if (qa && !existsSync(ENV) && existsSync(SHARED_QA)) copyFileSync(SHARED_QA, ENV);
if (!existsSync(ENV)) copyFileSync(".env.example", ENV);
let text = readFileSync(ENV, "utf8");
const read = key => text.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1].trim().replace(/^"(.*)"$/, "$1") ?? "";
const write = (key, value) => {
  const line = `${key}=${value}`;
  text = new RegExp(`^${key}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${key}=.*$`, "m"), line) : `${text.trimEnd()}\n${line}\n`;
};

const secret = (bytes = 32) => randomBytes(bytes).toString("base64url");
const generated = [];
const ensure = (key, make) => { if (!read(key)) { write(key, make()); generated.push(key); } };
ensure("POSTGRES_PASSWORD", () => secret(24));
if (qa) ensure("DB_PORT", () => "54522");
write("DATABASE_URL", `postgresql://postgres:${read("POSTGRES_PASSWORD")}@127.0.0.1:${read("DB_PORT") || "54322"}/postgres`);
if (qa) write("NEXT_PUBLIC_APP_URL", "http://localhost:3100");
else ensure("NEXT_PUBLIC_APP_URL", () => "http://localhost:3000");
ensure("BANK_TOKEN_ENCRYPTION_KEY", () => randomBytes(32).toString("base64"));
ensure("CRON_SECRET", () => secret());
ensure("MONEO_OWNER_EMAIL", () => "owner@moneo.local");
writeFileSync(ENV, text);
if (qa) { mkdirSync(dirname(SHARED_QA), { recursive: true }); writeFileSync(SHARED_QA, text); }
if (generated.length) console.log(`Generated in .env: ${generated.join(", ")}`);

try {
  execFileSync("docker", ["info"], { stdio: "ignore" });
} catch (error) {
  console.error(error.code === "ENOENT"
    ? "\nDocker is not installed. Install Docker Desktop from https://docs.docker.com/get-docker/, start it, then run npm run setup again."
    : "\nDocker is not running. Start Docker Desktop, wait until it says it is running, then run npm run setup again.");
  process.exit(1);
}
console.log("Starting the database (the first run downloads it and takes a few minutes)…");
execFileSync("docker", ["compose", ...(qa ? ["-p", "moneo-qa", "--env-file", ENV] : []), "up", "--detach", "--wait", ...(qa ? [] : ["--remove-orphans"])], { stdio: "inherit" });

const connect = user => postgres(read("DATABASE_URL"), { user, max: 1, onnotice: () => {} });
const admin = connect("supabase_admin"), db = connect("postgres");
try {
  await admin.unsafe(readFileSync("desktop/bootstrap/20-app.sql", "utf8"));
  await db`create schema if not exists supabase_migrations`;
  await db`create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)`;
  const applied = new Set((await db`select version from supabase_migrations.schema_migrations`).map(row => row.version));
  const pending = readdirSync("supabase/migrations").filter(file => file.endsWith(".sql")).sort().filter(file => !applied.has(file.split("_")[0]));
  for (const file of pending) {
    const source = readFileSync(`supabase/migrations/${file}`, "utf8"), version = file.split("_")[0];
    await db.begin(async tx => {
      await tx.unsafe(source);
      await tx`insert into supabase_migrations.schema_migrations (version, name, statements) values (${version}, ${file.slice(version.length + 1, -4)}, ${[source]})`;
    });
  }
  console.log(pending.length ? `Applied ${pending.length} migration(s).` : "Database is up to date.");
  await admin`insert into auth.users (id, aud, role, email)
    select gen_random_uuid(), 'authenticated', 'authenticated', ${read("MONEO_OWNER_EMAIL")}
    where not exists (select 1 from auth.users where email = ${read("MONEO_OWNER_EMAIL")})`;
} finally {
  await Promise.all([admin.end(), db.end()]);
}


const OLD_FILES = "moneo_storage-data";
const files = resolve(".data", "files");
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (!qa && !existsSync(files) && docker("volume", "ls", "--quiet", "--filter", `name=^${OLD_FILES}$`).trim()) {
  const partial = `${files}.partial`;
  mkdirSync(partial, { recursive: true });
  docker("run", "--rm", "--user", "root", "--entrypoint", "sh", "--volume", `${OLD_FILES}:/from:ro`, "--volume", `${partial}:/to`,
    docker("compose", "config", "--images").trim(), "-c",
    'cd /from/stub/stub 2>/dev/null || exit 0; find . -type f -exec dirname {} ";" | sort -u | while read -r name; do mkdir -p "/to/$(dirname "$name")" && cp "$name/$(ls -t "$name" | head -n 1)" "/to/$name" || exit 1; done');
  renameSync(partial, files);
  console.log(`Copied your imported files and attachments to ${files}.`);
}
if (qa) {
  console.log("The test backend is ready (.env.qa). Next: npm run qa:auth, then npm run test:e2e or npm run test:db.");
  process.exit(0);
}
try {
  process.env.TRUST_STORES = "system,nss";
  const { createSelfSignedCertificate } = createRequire(import.meta.url)("next/dist/lib/mkcert.js");
  if (!(await createSelfSignedCertificate("localhost", ".data"))) throw new Error("mkcert did not create a certificate");
  console.log("Local HTTPS certificate for bank connections is ready.");
} catch (error) {
  console.warn(`Could not create the local HTTPS certificate (${error.message}). Bank connections need it; rerun setup to try again.`);
}

console.log(`
Setup is done. Next:
  1. Start Moneo:  npm run build && npm start   (npm run dev while developing)
  2. Open ${read("NEXT_PUBLIC_APP_URL")}
  3. In Settings → Keys and connections, sign in with ChatGPT or paste an OpenAI API key.
     Connecting a bank or Scalable Capital is optional and is done there too.
     So is using Moneo from your phone or tablet (Phone and tablet).
You never need to edit .env.`);
