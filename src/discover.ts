import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Ats, Board } from "./types.js";
import { ensureHome, paths } from "./paths.js";
import { BOARD_SOURCES, type BoardsFile } from "./sources/index.js";

const SUFFIXES = new Set(["inc", "labs", "lab", "ai", "hq", "co", "corp", "llc", "ltd", "technologies", "technology", "group"]);

/** Likely ATS slugs for a company name, most probable first (max 6). */
export function slugCandidates(name: string): string[] {
  const words = name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9\s-]/g, "").split(/[\s-]+/).filter(Boolean);
  const core = words.filter(w => !SUFFIXES.has(w));
  const variants = [
    words.join(""), words.join("-"), core.join(""), core.join("-"),
    core[0] ?? "", `${core.join("")}hq`,
  ];
  return [...new Set(variants.filter(v => v.length > 1))].slice(0, 6);
}

const PROBE_ORDER: Ats[] = ["greenhouse", "lever", "ashby", "workable", "recruitee", "smartrecruiters"];

/** Probe every board ATS for a company; hits with open jobs come first. */
export async function discoverCompany(name: string): Promise<Array<Board & { jobCount: number }>> {
  const hits: Array<Board & { jobCount: number }> = [];
  const probes = slugCandidates(name).flatMap(slug => PROBE_ORDER.map(async ats => {
    try {
      const jobs = await BOARD_SOURCES[ats]!(slug);
      // SmartRecruiters answers 200 with nothing for any slug, so an empty result proves nothing there
      if (!jobs.length && ats === "smartrecruiters") return;
      hits.push({ ats, slug, company: jobs[0]?.company, jobCount: jobs.length });
    } catch { /* not on this ATS */ }
  }));
  await Promise.all(probes);
  return hits.sort((a, b) => (b.jobCount > 0 ? 1 : 0) - (a.jobCount > 0 ? 1 : 0) || b.jobCount - a.jobCount);
}

/** Merge boards into ~/.openapply/boards.json (same format as data/boards.json). */
export function addUserBoards(boards: Board[]): void {
  ensureHome();
  let data: BoardsFile = {};
  if (existsSync(paths.userBoards)) {
    try { data = JSON.parse(readFileSync(paths.userBoards, "utf8")) ?? {}; } catch { data = {}; }
  }
  for (const b of boards) {
    const list = (data[b.ats] ??= []);
    const i = list.findIndex(e => (typeof e === "string" ? e : e.slug) === b.slug);
    const entry = b.company ? { slug: b.slug, company: b.company } : b.slug;
    if (i < 0) list.push(entry);
    else if (b.company) list[i] = entry;
  }
  writeFileSync(paths.userBoards, JSON.stringify(data, null, 2) + "\n");
}
