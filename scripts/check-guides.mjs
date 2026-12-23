import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const LINES = { "AGENTS.md": 130, nested: 45, skill: 95 };
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "*AGENTS.md", "*SKILL.md", "README.md", "desktop/README.md", "e2e/README.md", "supabase/tests/README.md"], { encoding: "utf8" }).trim().split("\n");
const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
const tops = new Set(execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { encoding: "utf8" }).split("\n").map(file => file.split("/")[0]));
const problems = [];

for (const file of files) {
  const text = readFileSync(file, "utf8"), folder = path.dirname(file);
  const budget = file === "AGENTS.md" ? LINES["AGENTS.md"] : file.endsWith("AGENTS.md") ? LINES.nested : file.endsWith("SKILL.md") ? LINES.skill : Infinity;
  const lines = text.trimEnd().split("\n").length;
  if (lines > budget) problems.push(`${file} has ${lines} lines; its budget is ${budget}. Replace a rule with a check (skill review-to-rule) or move it to the guide of the area it is about.`);
  for (const [, script] of text.matchAll(/npm run ([\w:-]+)/g)) if (!scripts[script]) problems.push(`${file} names "npm run ${script}", which package.json does not have.`);
  for (const [, name] of text.matchAll(/`([\w.@-]+\/[\w./@[\]-]*)`/g)) {
    if (!tops.has(name.split("/")[0]) || /^\.(qa|build|data)\//.test(name)) continue;
    if (!existsSync(name) && !existsSync(path.join(folder, name))) problems.push(`${file} names \`${name}\`, which does not exist.`);
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Checked ${files.length} guides.`);
