// Validator for agents: node tools/validate-skill.mjs <skill folder> [claude,codex,pi]
// Written by the Paseo Skills plugin. Generated from server/lint.ts; do not edit by hand.
// Prints the issues and exits 1 when an error or warning is left for a required harness.
import { lintSkill, type Harness } from "./lint.ts";

const [dir, list] = process.argv.slice(2);
if (!dir) {
  console.error("Usage: node tools/validate-skill.mjs <skill folder> [claude,codex,pi]");
  process.exit(2);
}
const harnesses = (list ? list.split(",") : ["claude", "codex", "pi"]) as Harness[];
const { issues, lines } = lintSkill(dir, { harnesses });
const blocking = issues.filter((i) => i.level === "error" || (i.level === "warn" && (i.harnesses.length === 0 || i.harnesses.some((h) => harnesses.includes(h)))));
for (const i of issues) console.log(`${i.level.toUpperCase()}  ${i.text}\n       ${i.why}`);
console.log(`\n${lines} lines in SKILL.md. ${blocking.length ? `${blocking.length} problem(s) to fix.` : "PASS"}`);
process.exit(blocking.length ? 1 : 0);
