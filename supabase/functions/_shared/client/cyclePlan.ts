// deno-lint-ignore-file no-explicit-any
// Plan v2 and close v2 (docs/client-progress-redesign.md, phase 2). Pure functions, no model, no database.
//   plan   : commitments (what this cycle promises) + rationale (why, from last cycle's delivery)
//   close  : delivery (each commitment's target next to what actually happened) + goal_progress
// Delivery and progress are computed from the same cycle_window_metrics numbers the portal and the cycle
// review use, so nothing here is written by a model and nothing can be invented.
import type { TierPolicy } from "../billing/tierPolicy.ts";
import { GOAL_METRICS, isGoalMetric, type GoalEngine, type GoalMetricId, type MetricReading } from "./goalMetrics.ts";

export type Readings = Record<GoalMetricId, MetricReading>;

export interface Commitment {
  id: string;
  engine: GoalEngine;
  metric: GoalMetricId;
  /** the active goal this commitment serves, if one exists for the metric */
  goal_id: string | null;
  label: string;
  unit: string;
  target: number;
  /** where a score started when the cycle was planned (scores are judged by movement; counts start at zero) */
  baseline: number | null;
}

export interface ActiveGoal { id: string; metric: string | null; baseline_value: number | string | null; target_value: number | string | null }

export type DeliveryStatus = "met" | "partial" | "missed" | "unmeasured";
export interface DeliveryRow { commitment_id: string; metric: GoalMetricId; label: string; target: number; actual: number | null; status: DeliveryStatus }
export interface GoalProgressRow { goal_id: string; metric: GoalMetricId; start: number | null; end: number | null; target: number | null }
export interface Rationale { from_cycle_no: number | null; summary: string; evidence: string[] }

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * What this cycle promises. Counts come from the tier (what the client pays for); an SEO commitment exists
 * only when an admin has confirmed an SEO goal AND there is a measured score to move from.
 */
export function buildCommitments(input: {
  cycleNo: number;
  policy: TierPolicy;
  goals: ActiveGoal[];
  readings: Readings;
}): Commitment[] {
  const { cycleNo, policy, goals, readings } = input;
  const goalFor = (m: GoalMetricId) => goals.find((g) => g.metric === m)?.id ?? null;
  const out: Commitment[] = [];
  const add = (metric: GoalMetricId, target: number, label: string, baseline: number | null) =>
    out.push({ id: `c${cycleNo}-${metric}`, engine: GOAL_METRICS[metric].engine, metric, goal_id: goalFor(metric), label, unit: GOAL_METRICS[metric].unit, target, baseline });

  const posts = policy.social.postsPerMonth;
  if (posts > 0) add("posts", posts, `Publish ${posts} social posts`, null);

  if (policy.prospect.enabled && policy.prospect.discoveryBatch > 0) {
    add("leads", policy.prospect.discoveryBatch, `Find ${policy.prospect.discoveryBatch} new outreach leads`, null);
  }

  const seoGoal = goals.find((g) => g.metric === "seo_score");
  const seoTarget = num(seoGoal?.target_value);
  const seoNow = readings.seo_score.value;
  if (seoGoal && seoTarget !== null && seoNow !== null && seoTarget > seoNow) {
    add("seo_score", seoTarget, `Raise the SEO audit score from ${seoNow} to ${seoTarget}`, seoNow);
  }
  return out;
}

/** Plan against actual. A commitment with no measurement is "unmeasured", never counted as zero. */
export function computeDelivery(commitments: Commitment[], actual: Readings): DeliveryRow[] {
  return commitments.map((c) => {
    const value = isGoalMetric(c.metric) ? actual[c.metric].value : null;
    const row = { commitment_id: c.id, metric: c.metric, label: c.label, target: c.target, actual: value };
    if (value === null) return { ...row, status: "unmeasured" as const };
    if (value >= c.target) return { ...row, status: "met" as const };
    const moved = GOAL_METRICS[c.metric].kind === "score" ? c.baseline !== null && value > c.baseline : value > 0;
    return { ...row, status: moved ? ("partial" as const) : ("missed" as const) };
  });
}

/** Each active goal: where it started, where it is at the end of the window, where it should get to. */
export function computeGoalProgress(goals: ActiveGoal[], actual: Readings): GoalProgressRow[] {
  const out: GoalProgressRow[] = [];
  for (const g of goals) {
    if (!isGoalMetric(g.metric)) continue;
    out.push({ goal_id: g.id, metric: g.metric, start: num(g.baseline_value), end: actual[g.metric].value, target: num(g.target_value) });
  }
  return out;
}

/** One-line tally of a delivery list, for the rationale and for people reading a cycle. */
export function deliverySummary(rows: DeliveryRow[]): string {
  const measured = rows.filter((r) => r.status !== "unmeasured");
  if (rows.length === 0) return "";
  const met = measured.filter((r) => r.status === "met").length;
  return `${met} of ${rows.length} commitments met` + (measured.length < rows.length ? ` (${rows.length - measured.length} not measurable)` : "");
}

/**
 * Why this plan follows from the last one. Deterministic: it states last cycle's computed delivery and
 * the bets being tried, both already in the data. A model never writes this.
 */
export function buildRationale(prev: { cycle_no: number; digest: Record<string, any> | null } | null, bets: Array<{ change: string }> = []): Rationale {
  const evidence: string[] = [];
  const parts: string[] = [];
  const delivery: DeliveryRow[] = Array.isArray(prev?.digest?.delivery) ? prev!.digest!.delivery : [];
  if (prev && delivery.length) {
    parts.push(`Last cycle (${prev.cycle_no}): ${deliverySummary(delivery)}.`);
    for (const r of delivery) evidence.push(`cycle ${prev.cycle_no} ${r.metric}: ${r.actual ?? "n/a"} of ${r.target} (${r.status})`);
    const short = delivery.filter((r) => r.status === "missed" || r.status === "partial");
    if (short.length) parts.push(`Falling short: ${short.map((r) => r.label.toLowerCase()).join("; ")}.`);
  } else if (prev) {
    parts.push(`Cycle ${prev.cycle_no} closed without a commitment record, so this plan starts from the client's tier.`);
  } else {
    parts.push("First planned cycle: commitments come from the client's tier.");
  }
  for (const b of bets.slice(0, 2)) parts.push(`Trying: ${b.change}`);
  return { from_cycle_no: prev?.cycle_no ?? null, summary: parts.join(" "), evidence: evidence.slice(0, 8) };
}
