// deno-lint-ignore-file no-explicit-any
// The goal metric registry: the ONLY metrics a goal may use, and how each one's current value is read.
// A goal whose metric is not here cannot be created, so a goal can never silently stop updating.
//
// Values come from cycle_window_metrics (the same numbers the portal cycle card and the cycle review
// use), read through cycleReview.metricValue so there is one definition of each number.
//
// Deliberately NOT here yet:
//   visits   - only exists when the client has Google Analytics connected
//   replies, opens, clicks, social_views - counts are tiny at this client volume, so a target on them
//                                          would be noise. Add them once there is enough data.
import { metricValue, type Metric, type Window } from "./cycleReview.ts";

export type GoalMetricId = "seo_score" | "posts" | "leads";
export type GoalEngine = "seo" | "social" | "prospect";

export interface GoalMetric {
  id: GoalMetricId;
  engine: GoalEngine;
  label: string;
  unit: string;
  /** score: a level reached by a date. count: events per 30 days. */
  kind: "score" | "count";
  min: number;
  max: number;
}

export const GOAL_METRICS: Record<GoalMetricId, GoalMetric> = {
  seo_score: { id: "seo_score", engine: "seo", label: "SEO audit score", unit: "/ 100", kind: "score", min: 0, max: 100 },
  posts: { id: "posts", engine: "social", label: "Posts published", unit: "per 30 days", kind: "count", min: 1, max: 200 },
  leads: { id: "leads", engine: "prospect", label: "New outreach leads", unit: "per 30 days", kind: "count", min: 1, max: 5000 },
};

export const GOAL_METRIC_IDS = Object.keys(GOAL_METRICS) as GoalMetricId[];

export function isGoalMetric(m: unknown): m is GoalMetricId {
  return typeof m === "string" && Object.prototype.hasOwnProperty.call(GOAL_METRICS, m);
}

/** Why a target is not acceptable, or null if it is. Goals only go up: a target at or below the baseline is a mistake. */
export function validateTarget(metric: GoalMetricId, baseline: number | null, target: unknown): string | null {
  const m = GOAL_METRICS[metric];
  if (typeof target !== "number" || !Number.isFinite(target)) return "target must be a number";
  if (target < m.min || target > m.max) return `target for ${m.label} must be between ${m.min} and ${m.max}`;
  if (baseline !== null && target <= baseline) return `target must be above the current ${m.label} (${baseline})`;
  return null;
}

export interface MetricReading {
  value: number | null;
  /** length of the window the value covers, in days (counts are per this many days) */
  days: number;
}

/** Reads every goal metric from one window. Null where the number does not exist yet (e.g. no audit run). */
export function readingsFromWindow(w: Window | null | undefined): Record<GoalMetricId, MetricReading> {
  const days = w?.window?.days ?? 0;
  const read = (m: Metric): MetricReading => {
    if (!w) return { value: null, days };
    try {
      const v = metricValue(w, m);
      return { value: typeof v === "number" && Number.isFinite(v) ? v : null, days };
    } catch {
      return { value: null, days };
    }
  };
  return { seo_score: read("seo_score"), posts: read("posts"), leads: read("leads") };
}

/** cycle_window_metrics for [start, end) as goal-metric readings. Throws on a database error. */
export async function readWindowMetrics(supabase: any, clientId: string, start: Date, end: Date): Promise<Record<GoalMetricId, MetricReading>> {
  const { data, error } = await supabase.rpc("cycle_window_metrics", {
    p_client: clientId, p_start: start.toISOString(), p_end: end.toISOString(),
  });
  if (error) throw new Error(`cycle_window_metrics failed: ${error.message}`);
  return readingsFromWindow(data as Window);
}

/** Last `days` days of cycle_window_metrics for a client, as goal-metric readings. Throws on a database error. */
export function readGoalMetrics(supabase: any, clientId: string, days = 30): Promise<Record<GoalMetricId, MetricReading>> {
  const end = new Date();
  return readWindowMetrics(supabase, clientId, new Date(end.getTime() - days * 86_400_000), end);
}
