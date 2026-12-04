// Orders audit findings into an action plan. Pure, so it is unit tested.
//
// Source: marketingskills `seo-audit` skill. Its plan runs in four buckets: fixes
// that block indexing first, then high-impact work, then quick wins, then long-term.
// Ranking everything by impact / effort alone put a trivial low-value fix (an
// llms.txt file, impact 2 effort 1) above a missing sitemap (impact 3 effort 2).
// Inside a bucket the order is impact first, then effort.

import { CHECKS } from "./seoRubric.ts";

export type PlanBucket = "fix_first" | "high_impact" | "quick_wins" | "long_term";
export const PLAN_BUCKETS: PlanBucket[] = ["fix_first", "high_impact", "quick_wins", "long_term"];

export interface PlanInput { id: string; check_id: string; impact: number; effort: number }

export function bucketOf(f: Pick<PlanInput, "check_id" | "impact" | "effort">): PlanBucket {
  if (CHECKS[f.check_id]?.blocksIndexing) return "fix_first";
  if (f.impact >= 4) return "high_impact";
  if (f.effort <= 2) return "quick_wins";
  return "long_term";
}

/** Finding ids in plan order: bucket first, then higher impact, then lower effort. Stable for ties. */
export function orderActionPlan(findings: PlanInput[]): string[] {
  const rank = (f: PlanInput) => PLAN_BUCKETS.indexOf(bucketOf(f));
  return findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) =>
      rank(a.f) - rank(b.f) ||
      b.f.impact - a.f.impact ||
      a.f.effort - b.f.effort ||
      a.i - b.i)
    .map((x) => x.f.id);
}

/** The same findings grouped for display. Empty buckets are omitted. */
export function groupActionPlan(findings: PlanInput[]): { bucket: PlanBucket; ids: string[] }[] {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const out = new Map<PlanBucket, string[]>();
  for (const id of orderActionPlan(findings)) {
    const b = bucketOf(byId.get(id)!);
    out.set(b, [...(out.get(b) ?? []), id]);
  }
  return PLAN_BUCKETS.filter((b) => out.has(b)).map((bucket) => ({ bucket, ids: out.get(bucket)! }));
}
