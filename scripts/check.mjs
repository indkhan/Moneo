import { spawn } from "node:child_process";

const CHECKS = {
  guides: "npm run check:guides",
  privacy: "npm run check:privacy",
  features: "npm run check:features",
  unused: "npm run check:unused",
  types: "npm run typecheck",
  lint: "node --run lint:only -- --cache --cache-location .qa/eslintcache",
  test: "npx vitest run --reporter=dot --silent",
};
const TAIL = 80;

const run = ([name, command]) => new Promise(resolve => {
  const started = Date.now(), child = spawn(command, { shell: true, env: { ...process.env, NO_COLOR: "1" } });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { output += chunk; });
  child.on("close", code => {
    console.log(`${code ? "FAIL" : "ok  "} ${name} ${((Date.now() - started) / 1000).toFixed(0)}s`);
    resolve({ name, command, code, output });
  });
});

const failed = (await Promise.all(Object.entries(CHECKS).map(run))).filter(check => check.code);
for (const { name, command, output } of failed) console.log(`\n--- ${name}: ${command}\n${output.trimEnd().split("\n").slice(-TAIL).join("\n")}`);
process.exitCode = failed.length ? 1 : 0;
