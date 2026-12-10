// "Resolved since last audit": a finding counts only when we looked again and it was not there.
// Absent is not the same as fixed. A page that dropped out of the crawl, a speed test that was not
// sampled this time, or a site-wide finding re-anchored to a different page all make a finding
// disappear without anyone changing the site, and the client would be told something was fixed.

export interface PrevFinding { id: string; check_id: string; pages: string[]; scope?: "site"; status?: string }
export interface NowSignal { url: string; reachable: boolean; performance: unknown | null }

const PERF_CHECKS = new Set(["perf_poor", "perf_lcp", "perf_cls", "perf_inp"]);

export function countResolved(prev: PrevFinding[], nowIds: Set<string>, nowSignals: NowSignal[]): number {
  const byUrl = new Map(nowSignals.map((s) => [s.url, s]));
  let n = 0;
  for (const pf of prev) {
    if (nowIds.has(pf.id) || pf.status === "dismissed") continue;
    // Site-wide findings are re-evaluated on every audit, so absence is a real answer.
    if (pf.scope === "site") { n++; continue; }
    const page = pf.pages[0];
    const s = page ? byUrl.get(page) : undefined;
    if (!s || !s.reachable) continue;                       // not re-checked: unknown, not fixed
    if (PERF_CHECKS.has(pf.check_id) && s.performance == null) continue; // speed not measured this run
    n++;
  }
  return n;
}
