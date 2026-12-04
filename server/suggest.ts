// Suggestions for skills whose origin is a guess. Public skill catalogs are checked with gh
// (read-only, public repos, no personal data sent), and the result is cached for a day.
import type { Origin, SkillGroup } from "../shared/contracts";
import { findGh } from "./repo";
import { run } from "./util";

/** Public repos that publish many skills at once. Checked by folder name under skills/. */
const CATALOGS = ["cloudflare/skills", "anthropics/skills", "vercel-labs/agent-skills", "remotion-dev/skills"];

let catalogCache: { at: number; names: Map<string, string[]> } | null = null;

async function catalogs(): Promise<Map<string, string[]>> {
  if (catalogCache && Date.now() - catalogCache.at < 86_400_000) return catalogCache.names;
  const names = new Map<string, string[]>();
  const gh = await findGh();
  if (gh) {
    await Promise.all(
      CATALOGS.map(async (repo) => {
        const r = await run(gh, ["api", `repos/${repo}/contents/skills`, "--jq", ".[] | select(.type==\"dir\") | .name"], { timeoutMs: 15_000 });
        if (r.code === 0) names.set(repo, r.stdout.split("\n").filter(Boolean));
      }),
    );
  }
  catalogCache = { at: Date.now(), names };
  return names;
}

export interface Cluster {
  id: string;
  title: string;
  detail: string;
  origin: Origin;
  source: string | null;
  installer: string | null;
  names: string[];
  extra: Array<{ name: string; note: string }>;
}

export async function suggestOrigins(groups: SkillGroup[]): Promise<Cluster[]> {
  const open = groups.filter((g) => g.scope === "user" && !g.originSure && !g.inRepo);
  const left = new Set(open.map((g) => g.name));
  const out: Cluster[] = [];
  for (const [repo, names] of await catalogs()) {
    const hits = open.filter((g) => left.has(g.name) && names.includes(g.name)).map((g) => g.name);
    if (hits.length < 2) continue;
    // Same family, but no longer in the catalog: probably an old copy.
    const prefix = repo.split("/")[0]!;
    const family = new Set(hits.flatMap((n) => [n.split("-")[0]!]));
    const stale = open.filter((g) => left.has(g.name) && !names.includes(g.name) && (family.has(g.name.split("-")[0]!) || g.name.includes(prefix))).map((g) => g.name);
    for (const n of hits) left.delete(n);
    for (const n of stale) left.delete(n);
    out.push({
      id: `catalog:${repo}`,
      title: `${hits.length} skills match ${repo}`,
      detail: `All ${hits.length} names are folders in the public repo ${repo}. Probably installed with npx skills.`,
      origin: "installed",
      source: repo,
      installer: "npx skills",
      names: hits.sort(),
      extra: stale.map((n) => ({ name: n, note: `Not in ${repo} any more. Old copy?` })),
    });
  }
  const vendor = open.filter((g) => left.has(g.name) && g.origin === "installed");
  if (vendor.length) {
    for (const g of vendor) left.delete(g.name);
    out.push({
      id: "vendor",
      title: `${vendor.length} skill${vendor.length > 1 ? "s" : ""} with vendor fields`,
      detail: "They have a license, version, or author field. Usually that means someone else wrote them. Some of your own skills have a version too.",
      origin: "installed",
      source: null,
      installer: null,
      names: vendor.map((g) => g.name),
      extra: [],
    });
  }
  const mine = open.filter((g) => left.has(g.name));
  if (mine.length)
    out.push({
      id: "mine",
      title: `${mine.length} skill${mine.length > 1 ? "s" : ""} with no installer sign`,
      detail: "No lock entry, no license, no marker. They look like yours.",
      origin: "own",
      source: null,
      installer: null,
      names: mine.map((g) => g.name),
      extra: [],
    });
  return out;
}
