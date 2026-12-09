import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { SkillFile } from "../shared/contracts";

const SKIP = new Set([".git", "node_modules", ".DS_Store", "__pycache__", ".venv"]);
const TEXT = /\.(txt|sh|bash|zsh|fish|py|js|mjs|cjs|ts|tsx|jsx|json|jsonc|ya?ml|toml|ini|cfg|conf|rb|php|go|rs|java|kt|swift|c|h|cpp|sql|html|css|scss|xml|csv|tmpl|tpl|env\.example|gitignore)$/i;
// 300 files: enough for any real skill, small enough to keep the list readable.
const MAX_FILES = 300;
// 200 kB: the same limit the file reader uses.
const MAX_TEXT = 200_000;

function kindOf(name: string, size: number): SkillFile["kind"] {
  const md = /\.(md|markdown|mdx)$/i.test(name);
  const text = md || TEXT.test(name) || !name.includes(".");
  if (!text) return "binary";
  if (size > MAX_TEXT) return "large";
  return md ? "markdown" : "text";
}

/** Every file in a skill folder: SKILL.md first, then other root files, then sub folders. */
export function listSkillFiles(dir: string): { files: SkillFile[]; truncated: boolean } {
  const files: SkillFile[] = [];
  let truncated = false;
  const walk = (d: string, depth: number) => {
    let names: string[] = [];
    try {
      names = readdirSync(d).sort((a, b) => a.localeCompare(b));
    } catch {
      return;
    }
    for (const n of names) {
      if (SKIP.has(n)) continue;
      if (files.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      const p = join(d, n);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      // 6 levels: deeper trees are almost always vendored code, not skill content.
      if (st.isDirectory()) {
        if (depth < 6) walk(p, depth + 1);
      } else if (st.isFile()) files.push({ rel: relative(dir, p).split(sep).join("/"), size: st.size, kind: kindOf(n, st.size) });
    }
  };
  walk(dir, 0);
  const rank = (f: SkillFile) => (f.rel === "SKILL.md" ? 0 : f.rel.includes("/") ? 2 : 1);
  files.sort((a, b) => rank(a) - rank(b) || a.rel.localeCompare(b.rel));
  return { files, truncated };
}
