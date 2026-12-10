// "No longer found since last audit": a finding counts only when we looked again and it was not
// there. Absent is not the same as fixed. A page that dropped out of the crawl, a speed test that
// was not sampled this time, or a site-wide finding re-anchored to a different page all make a
// finding disappear without anyone changing the site. Each counted finding is returned so the
// client can be shown exactly which ones, instead of a bare number.

export interface PrevFinding {
  id: string; check_id: string; pages: string[]; scope?: "site"; status?: string; plain_english?: string;
}
export interface NowSignal { url: string; reachable: boolean; performance: unknown | null }
export interface ResolvedItem { check_id: string; plain_english: string; page: string | null }

const PERF_CHECKS = new Set(["perf_poor", "perf_lcp", "perf_cls", "perf_inp"]);
// One finding per site however many pages it names. Older audits anchored it to the first page
// crawled, so its id changed between runs: match these by check, not by id.
const SINGLETON_CHECKS = new Set(["missing_llms_txt"]);

export function resolvedFindings(
  prev: PrevFinding[], nowIds: Set<string>, nowCheckIds: Set<string>, nowSignals: NowSignal[],
): ResolvedItem[] {
  const byUrl = new Map(nowSignals.map((s) => [s.url, s]));
  const out: ResolvedItem[] = [];
  const keep = (pf: PrevFinding) =>
    out.push({ check_id: pf.check_id, plain_english: pf.plain_english ?? pf.check_id, page: pf.pages[0] ?? null });
  for (const pf of prev) {
    if (nowIds.has(pf.id) || pf.status === "dismissed") continue;
    if (SINGLETON_CHECKS.has(pf.check_id)) { if (!nowCheckIds.has(pf.check_id)) keep(pf); continue; }
    // Site-wide findings are re-evaluated on every audit, so absence is a real answer.
    if (pf.scope === "site") { keep(pf); continue; }
    const s = pf.pages[0] ? byUrl.get(pf.pages[0]) : undefined;
    if (!s || !s.reachable) continue;                                      // not re-checked: unknown, not fixed
    if (PERF_CHECKS.has(pf.check_id) && s.performance == null) continue;   // speed not measured this run
    keep(pf);
  }
  return out;
}
