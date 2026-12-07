// Proposes goals for a client. Pure: given what was measured and what the client's tier promises, it returns
// conservative candidate goals for an admin to confirm. No model is involved on purpose: at this volume of data
// a model would invent plausible-looking numbers, so targets come from measured baselines with fixed caps, and
// every proposal carries the numbers it was computed from.
import type { TierPolicy } from "../billing/tierPolicy.ts";
import { GOAL_METRICS, type GoalEngine, type GoalMetricId } from "./goalMetrics.ts";

export interface GoalProposal {
  engine: GoalEngine;
  metric: GoalMetricId;
  objective: string;
  baseline_value: number | null;
  target_value: number;
  due_date: string;
  rationale: string;
  evidence: Record<string, unknown>;
}

export interface ProposalInput {
  policy: TierPolicy;
  /** last-30-day readings; null where nothing is measured yet */
  baselines: Partial<Record<GoalMetricId, number | null>>;
  /** metrics that already have a proposed or active goal: never proposed twice */
  open: GoalMetricId[];
  /** YYYY-MM-DD, normally the end of the client's current cycle */
  dueDate: string;
  windowDays?: number;
}

export const MAX_PROPOSALS = 3;
/** An SEO score is never proposed above this: the last points are the hardest and rarely worth chasing. */
export const SEO_CEILING = 95;

/** Closes a quarter of the gap to 100, at least 3 points, never past SEO_CEILING. Null when already at the ceiling. */
export function seoTarget(baseline: number): number | null {
  if (baseline >= SEO_CEILING) return null;
  const step = Math.max(3, Math.ceil((100 - baseline) * 0.25));
  return Math.min(SEO_CEILING, baseline + step);
}

/** A quarter more than last month, at least one more; from nothing, the tier's discovery batch. */
export function leadsTarget(baseline: number, discoveryBatch: number): number {
  if (baseline <= 0) return Math.max(1, discoveryBatch);
  return Math.max(baseline + 1, Math.ceil(baseline * 1.25));
}

export function proposeGoals(input: ProposalInput): GoalProposal[] {
  const { policy, baselines, dueDate } = input;
  const windowDays = input.windowDays ?? 30;
  const open = new Set(input.open);
  const out: GoalProposal[] = [];

  // SEO: needs a measured score. Without an audit there is nothing to set a target against.
  const seo = baselines.seo_score;
  if (!open.has("seo_score") && typeof seo === "number") {
    const target = seoTarget(seo);
    if (target !== null) {
      out.push({
        engine: "seo", metric: "seo_score",
        objective: `Raise the SEO audit score from ${seo} to ${target} by fixing the issues that affect the most pages`,
        baseline_value: seo, target_value: target, due_date: dueDate,
        rationale: `Latest audit scored ${seo}. The target closes about a quarter of the gap to 100 (at least 3 points), which is reachable by fixing the highest-impact issues.`,
        evidence: { baseline: seo, window_days: windowDays, tier: policy.tier, rule: "quarter-of-gap, min 3, cap 95" },
      });
    }
  }

  // Social: the plan's promise is the goal. Baseline is what actually published in the last 30 days.
  const planned = policy.social.postsPerMonth;
  if (!open.has("posts") && planned > 0) {
    const published = typeof baselines.posts === "number" ? baselines.posts : 0;
    if (planned > published) {
      out.push({
        engine: "social", metric: "posts",
        objective: `Publish ${planned} social posts this cycle`,
        baseline_value: published, target_value: planned, due_date: dueDate,
        rationale: `The ${policy.tier} plan includes ${planned} posts a month; ${published} were published in the last ${windowDays} days.`,
        evidence: { baseline: published, window_days: windowDays, tier: policy.tier, rule: "tier plan" },
      });
    }
  }

  // Outreach: only for tiers that include it. Modest growth on what was found, or the first batch.
  if (!open.has("leads") && policy.prospect.enabled) {
    const found = typeof baselines.leads === "number" ? baselines.leads : 0;
    const target = leadsTarget(found, policy.prospect.discoveryBatch);
    out.push({
      engine: "prospect", metric: "leads",
      objective: `Find ${target} new outreach leads this cycle`,
      baseline_value: found, target_value: target, due_date: dueDate,
      rationale: found > 0
        ? `${found} leads were found in the last ${windowDays} days; the target is about a quarter more.`
        : `No leads were found in the last ${windowDays} days; the target is one discovery batch for the ${policy.tier} plan.`,
      evidence: { baseline: found, window_days: windowDays, tier: policy.tier, rule: "quarter more, min +1; from zero, one batch" },
    });
  }

  // One per engine is guaranteed by construction (one metric per engine in the registry); cap the total anyway.
  return out.filter((p) => GOAL_METRICS[p.metric].engine === p.engine).slice(0, MAX_PROPOSALS);
}
