// deno-lint-ignore-file no-explicit-any
// The cycle review: when a cycle closes, one AI call reads that cycle's numbers next to the
// cycle before it (cycle_metrics), judges the bets made last time, and proposes at most two new
// bets for the next cycle. It decides nothing alone: code enforces the sample-size rule (small
// samples are always "inconclusive"), caps and shapes the output, and in "shadow" mode the result
// is only stored. In "live" mode its lines are added to `learned`, which the social strategy and
// the lead-research focus already read. Settings (admin_settings, text):
//   cycle_review          off (default) | shadow | live
//   cycle_review_clients  comma-separated client ids; empty = every client
import { callAIJson, MODELS } from "../ai/ai.ts";
import { fetchGaWindow } from "../google/analyticsData.ts";

export type ReviewMode = "off" | "shadow" | "live";
export type Scope = "social" | "prospect";
export const METRICS = ["posts", "social_views", "leads", "opens", "clicks", "replies", "visits", "seo_score"] as const;
export type Metric = typeof METRICS[number];
export type VerdictKind = "worked" | "failed" | "inconclusive";

export interface Bet { id: string; hypothesis: string; change: string; scope: Scope; metric: Metric; evidence: string }
export interface Verdict { bet_id: string; verdict: VerdictKind; evidence: string }
export interface Review {
  mode: ReviewMode;
  reviewed_cycle_no: number;
  reviewed_at: string;
  verdicts: Verdict[];
  findings: string[];
  bets: Bet[];
  learned: string[];
  /** Lines live mode appends to `learned`; stored so a resumed run does not recompute them. */
  lines: string[];
}

// A change is only believable with enough events in enough days. Same thresholds as the portal card.
export const MIN_DAYS = 5;
export const MIN_EVENTS = 5;
export const MAX_BETS = 2;

/** The slice of cycle_metrics a window carries (see supabase/migrations/20261127100000_cycle_metrics.sql). */
export interface Window {
  window: { days: number };
  social: { published: number; by_platform: Record<string, { views_total: number }> };
  outreach: { leads: number; opens: number; clicks: number; replies: number };
  website: { visits: number; days_with_data?: number };
  seo: { score_end: number | null };
}
export interface CycleMetricsData { cycle: { cycle_no: number }; current: Window; previous: { cycle_no: number; metrics: Window } | null }

export function metricValue(w: Window, m: Metric): number | null {
  switch (m) {
    case "posts": return w.social.published;
    case "social_views": return Object.values(w.social.by_platform).reduce((a, p) => a + p.views_total, 0);
    case "leads": return w.outreach.leads;
    case "opens": return w.outreach.opens;
    case "clicks": return w.outreach.clicks;
    case "replies": return w.outreach.replies;
    case "visits": return w.website.visits;
    case "seo_score": return w.seo.score_end;
  }
}

/** Enough evidence to call a result a win or a loss? Decided in code, never by the model. */
export function sampleOk(d: CycleMetricsData, m: Metric): boolean {
  const p = d.previous?.metrics;
  if (!p) return false;
  const cur = metricValue(d.current, m);
  const prev = metricValue(p, m);
  if (cur === null || prev === null) return false;
  if (m === "seo_score") return true; // a score, not a count of events
  return d.current.window.days >= MIN_DAYS && p.window.days >= MIN_DAYS && cur + prev >= MIN_EVENTS;
}

const utcDay = (t: string | number) => new Date(t).toISOString().slice(0, 10);

/**
 * cycle_metrics counts website visits from our old plugin tables, which are no longer written.
 * Google Analytics is the source now: replace each window's `website` with Google's numbers when
 * the client has Google connected, and mark it as having no data when they don't (so the review
 * treats visits as unknown instead of zero).
 */
export async function overlayGoogleTraffic(supabase: any, clientId: string, data: CycleMetricsData) {
  const windows: any[] = [data.current, ...(data.previous ? [data.previous.metrics] : [])];
  for (const w of windows) {
    const win = w?.window as { start?: string; end?: string } | undefined;
    if (!win?.start || !win?.end) continue;
    // The window's end is exclusive; Google wants inclusive days.
    const end = utcDay(Date.parse(win.end) - 86_400_000);
    const ga = await fetchGaWindow(supabase, clientId, utcDay(win.start), end);
    w.website = ga ?? { visits: 0, pageviews: 0, days_with_data: 0, window_days: w.website?.window_days ?? 0, top_referrers: [] };
  }
}

/** Each metric per day of its window, so the model compares rates instead of totals from unequal cycles. */
export function perDay(w: Window): Record<string, number | null> {
  const days = Math.max(w.window.days, 1);
  const out: Record<string, number | null> = {};
  for (const m of METRICS) {
    const v = metricValue(w, m);
    // Website data can cover only part of a window (collection starts when the plugin does), so
    // visits are per day WITH data, and unknown when there is none.
    const d = m === "visits" && w.website.days_with_data !== undefined ? w.website.days_with_data : days;
    out[m] = v === null || d === 0 ? null : m === "seo_score" ? v : Math.round((v / d) * 100) / 100;
  }
  return out;
}

const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const asList = (v: unknown, max: number, n: number) =>
  (Array.isArray(v) ? v : []).map((x) => clip(x, n)).filter(Boolean).slice(0, max);

/** Shapes the model's JSON into a Review. Unknown bet ids, bad scopes/metrics and extra bets are dropped. */
export function validateReview(raw: any, prior: Bet[], data: CycleMetricsData, mode: ReviewMode, now = new Date()): Review {
  const priorIds = new Set(prior.map((b) => b.id));
  const byId = new Map(prior.map((b) => [b.id, b]));
  const verdicts: Verdict[] = [];
  for (const v of Array.isArray(raw?.verdicts) ? raw.verdicts : []) {
    if (!priorIds.has(v?.bet_id) || verdicts.some((x) => x.bet_id === v.bet_id)) continue;
    const asked: VerdictKind = v.verdict === "worked" || v.verdict === "failed" ? v.verdict : "inconclusive";
    const ok = sampleOk(data, byId.get(v.bet_id)!.metric);
    verdicts.push({ bet_id: v.bet_id, verdict: ok ? asked : "inconclusive", evidence: clip(v.evidence, 300) });
  }
  // A bet nobody judged is still reported, as inconclusive, so it is never silently dropped.
  for (const b of prior) if (!verdicts.some((v) => v.bet_id === b.id)) verdicts.push({ bet_id: b.id, verdict: "inconclusive", evidence: "Not assessed." });

  const bets: Bet[] = [];
  for (const b of Array.isArray(raw?.bets) ? raw.bets : []) {
    if (bets.length >= MAX_BETS) break;
    if ((b?.scope !== "social" && b?.scope !== "prospect") || !METRICS.includes(b?.metric)) continue;
    const hypothesis = clip(b.hypothesis, 240), change = clip(b.change, 240), evidence = clip(b.evidence, 240);
    if (!hypothesis || !change || !evidence) continue; // a bet must name the figure it rests on
    if (bets.some((x) => x.metric === b.metric)) continue; // two bets on one metric cannot be told apart
    bets.push({ id: `c${data.cycle.cycle_no}-b${bets.length + 1}`, hypothesis, change, scope: b.scope, metric: b.metric, evidence });
  }
  return {
    mode, reviewed_cycle_no: data.cycle.cycle_no, reviewed_at: now.toISOString(), verdicts,
    findings: asList(raw?.findings, 5, 240), bets, learned: asList(raw?.learned, 4, 200), lines: [],
  };
}

/**
 * Is there enough activity in the cycle to steer a planner? Social needs MIN_EVENTS published posts,
 * prospect needs MIN_EVENTS leads, and the window needs MIN_DAYS. Below that the review is still
 * stored for people to read, but it adds nothing to `learned`.
 */
export function enoughFor(d: CycleMetricsData, scope: Scope): boolean {
  if (d.current.window.days < MIN_DAYS) return false;
  return (scope === "social" ? d.current.social.published : d.current.outreach.leads) >= MIN_EVENTS;
}

/** Lines appended to `learned` in live mode. The planners already read that list. */
export function reviewLines(r: Omit<Review, "lines">, prior: Bet[], d: CycleMetricsData): string[] {
  const byId = new Map(prior.map((b) => [b.id, b]));
  const out: string[] = [];
  for (const v of r.verdicts) {
    const b = byId.get(v.bet_id);
    if (b && v.verdict === "worked") out.push(`Keep doing: ${b.change}`);
    if (b && v.verdict === "failed") out.push(`Stop: ${b.change}`);
  }
  for (const b of r.bets) if (enoughFor(d, b.scope)) out.push(`Try this cycle (${b.scope}): ${b.change}`);
  if (enoughFor(d, "social") && enoughFor(d, "prospect")) out.push(...r.learned); // free text: only when both sides have data
  return out.slice(0, 8);
}

export const REVIEW_SYSTEM = `You review one marketing client's last billing cycle for an agency's AI planner.
You get that cycle's numbers next to the cycle before it, the bets made last time, and the client's goals.

Rules:
- Use only the numbers given, quoted exactly. Never invent a figure, cause or result, and never compute a percentage or rate yourself.
- Check the direction of every comparison before writing it: a number that went from 113 to 160 rose. Say "rose", "fell" or "flat" only after comparing the two values.
- Samples are usually small and cycles differ in length. If the data cannot show a difference, say so: verdict "inconclusive", and say what is missing. Do not guess a winner.
- Judge each previous bet against its own metric: "worked", "failed" or "inconclusive".
- Every group carries its count (posts, measured). A platform, pillar or post with fewer than ${MIN_EVENTS} posts is an anecdote: never call it best or worst, never say it "performs" or "should be prioritized". With one post, say nothing about it.
- Cycles differ in length. Compare the "per_day" figures, never the raw totals, when you say something rose or fell (seo_score is a score, not per day). A total that is lower only because the cycle was shorter is not a drop.
- Propose at most ${MAX_BETS} new bets, each on a DIFFERENT metric, each with "evidence": the exact figure it rests on. If no figure supports a change, propose no bet. Change little, so the result can be attributed. A bet changes ONE thing the planners control: a content topic or pillar, platform mix or posting cadence (scope "social"), or a lead-research angle (scope "prospect").
- Never propose publishing, sending, brand or offer changes, or spending.
- "metric" must be one of: ${METRICS.join(", ")}.
Reply with JSON only: {"verdicts":[{"bet_id":"","verdict":"","evidence":""}],"findings":[""],"bets":[{"hypothesis":"","change":"","scope":"","metric":"","evidence":""}],"learned":[""]}
"findings" are 3 to 5 plain observations. "learned" are short lines a content planner can follow.`;

export interface ReviewDeps {
  callModel: (system: string, prompt: string, clientId: string) => Promise<unknown>;
  now?: () => Date;
}
const defaultModel: ReviewDeps["callModel"] = (system, prompt, clientId) =>
  callAIJson({ system, prompt, model: MODELS.creative, maxTokens: 1500, temperature: 0.2, source: "cycle-review", clientId, promptId: "cycle-review.v1" });

export async function reviewMode(supabase: any, clientId: string): Promise<ReviewMode> {
  const { data } = await supabase.from("admin_settings").select("key, value").in("key", ["cycle_review", "cycle_review_clients"]);
  const get = (k: string) => (data ?? []).find((r: any) => r.key === k)?.value ?? "";
  const mode = get("cycle_review");
  if (mode !== "shadow" && mode !== "live") return "off";
  const only = String(get("cycle_review_clients")).split(",").map((s) => s.trim()).filter(Boolean);
  return only.length === 0 || only.includes(clientId) ? mode : "off";
}

/**
 * Reviews the latest closed cycle before `before` (the cycle now being planned). Returns null when
 * the review is off or there is nothing to review. It throws on a model or database failure; the
 * caller catches that so rollover is never blocked.
 */
export async function runCycleReview(
  supabase: any,
  clientId: string,
  before: { period_end: string },
  deps: ReviewDeps = { callModel: defaultModel },
): Promise<Review | null> {
  const mode = await reviewMode(supabase, clientId);
  if (mode === "off") return null;

  const { data: closed } = await supabase.from("client_cycles").select("id, plan")
    .eq("client_account_id", clientId).eq("status", "closed").lt("period_end", before.period_end)
    .order("period_end", { ascending: false }).limit(1).maybeSingle();
  if (!closed) return null;

  const { data: metrics, error } = await supabase.rpc("cycle_metrics", { p_client_account_id: clientId, p_cycle_id: closed.id });
  if (error) throw new Error(`cycle_metrics failed: ${error.message}`);
  if (!metrics) return null;
  const data = metrics as CycleMetricsData;
  await overlayGoogleTraffic(supabase, clientId, data);

  const prior: Bet[] = Array.isArray(closed.plan?.review?.bets) ? closed.plan.review.bets : [];
  const { data: goals } = await supabase.from("client_goals")
    .select("engine, objective, metric, baseline_value, target_value, due_date").eq("client_account_id", clientId).eq("status", "active");

  const rates = { current: perDay(data.current), previous: data.previous ? perDay(data.previous.metrics) : null };
  const prompt = JSON.stringify({ cycle_metrics: data, per_day: rates, previous_bets: prior, goals: goals ?? [] });
  const raw = await deps.callModel(REVIEW_SYSTEM, prompt, clientId);
  const review = validateReview(raw, prior, data, mode, deps.now?.());
  review.lines = reviewLines(review, prior, data);
  return review;
}
