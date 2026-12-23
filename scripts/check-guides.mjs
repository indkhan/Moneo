import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const LINES = { "AGENTS.md": 45, "README.md": Infinity, "FEATURES.md": Infinity, skill: 70 };
const tracked = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" }).trim().split("\n").filter(file => existsSync(file));
const files = tracked.filter(file => /\.(md|mdx)$/.test(file));
const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
const tops = new Set(tracked.map(file => file.split("/")[0]));
const problems = [];

for (const file of files) {
  const budget = LINES[file] ?? (/^\.(agents|claude)\/skills\/[\w-]+\/SKILL\.md$/.test(file) ? LINES.skill : 0);
  if (!budget) {
    problems.push(`${file}: the repo keeps no plans, notes or second guides. Say it with a name, a type, a lint rule or a test; put open work in a GitHub issue.`);
    continue;
  }
  const text = readFileSync(file, "utf8"), lines = text.trimEnd().split("\n").length;
  if (lines > budget) problems.push(`${file} has ${lines} lines; its budget is ${budget}. Turn a rule into a check (skill garden) and delete it here.`);
  for (const [, script] of text.matchAll(/npm run ([\w:-]+)/g)) if (!scripts[script]) problems.push(`${file} names "npm run ${script}", which package.json does not have.`);
  if (file === "FEATURES.md") continue;
  for (const [, name] of text.matchAll(/`([\w.@-]+\/[\w./@[\]-]*)`/g)) {
    if (!tops.has(name.split("/")[0]) || /^\.(qa|build|data)\//.test(name)) continue;
    if (!existsSync(name) && !existsSync(path.join(path.dirname(file), name))) problems.push(`${file} names \`${name}\`, which does not exist.`);
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Checked ${files.length} guides.`);
