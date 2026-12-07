// deno-lint-ignore-file no-explicit-any
import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { tierPolicy } from "../billing/tierPolicy.ts";
import { buildCommitments, buildRationale, computeDelivery, computeGoalProgress, deliverySummary } from "./cyclePlan.ts";

const r = (seo: number | null, posts: number | null, leads: number | null): any => ({
  seo_score: { value: seo, days: 30 }, posts: { value: posts, days: 30 }, leads: { value: leads, days: 30 },
});
const seoGoal = { id: "g1", metric: "seo_score", baseline_value: "83", target_value: "90" };

Deno.test("commitments come from the tier; foundation has no outreach commitment", () => {
  const f = buildCommitments({ cycleNo: 2, policy: tierPolicy("foundation"), goals: [], readings: r(null, 1, 0) });
  assertEquals(f.map((c) => c.metric), ["posts"]);
  assertEquals(f[0].target, 4);
  assertEquals(f[0].id, "c2-posts");
  const t = buildCommitments({ cycleNo: 2, policy: tierPolicy("transformation"), goals: [], readings: r(null, 1, 0) });
  assertEquals(t.map((c) => c.metric), ["posts", "leads"]);
});

Deno.test("an SEO commitment needs a confirmed goal, a measured score, and a target above it", () => {
  const p = tierPolicy("growth");
  assertEquals(buildCommitments({ cycleNo: 1, policy: p, goals: [], readings: r(80, 0, 0) }).some((c) => c.metric === "seo_score"), false);
  assertEquals(buildCommitments({ cycleNo: 1, policy: p, goals: [seoGoal], readings: r(null, 0, 0) }).some((c) => c.metric === "seo_score"), false);
  assertEquals(buildCommitments({ cycleNo: 1, policy: p, goals: [seoGoal], readings: r(95, 0, 0) }).some((c) => c.metric === "seo_score"), false);
  const c = buildCommitments({ cycleNo: 1, policy: p, goals: [seoGoal], readings: r(83, 0, 0) }).find((x) => x.metric === "seo_score")!;
  assertEquals([c.target, c.baseline, c.goal_id], [90, 83, "g1"]);
});

Deno.test("delivery: met, partial, missed, and unmeasured is never zero", () => {
  const cs = buildCommitments({ cycleNo: 1, policy: tierPolicy("transformation"), goals: [seoGoal], readings: r(83, 0, 0) });
  const by = (a: any) => Object.fromEntries(computeDelivery(cs, a).map((d) => [d.metric, d.status]));
  assertEquals(by(r(90, 20, 20)), { posts: "met", leads: "met", seo_score: "met" });
  assertEquals(by(r(86, 5, 3)), { posts: "partial", leads: "partial", seo_score: "partial" });
  assertEquals(by(r(83, 0, 0)), { posts: "missed", leads: "missed", seo_score: "missed" });
  assertEquals(by(r(80, 0, 0)).seo_score, "missed"); // a score that fell is not progress
  assertEquals(by(r(null, null, 0)), { posts: "unmeasured", leads: "missed", seo_score: "unmeasured" });
});

Deno.test("goal progress reports start, end and target; ignores goals outside the registry", () => {
  const rows = computeGoalProgress([seoGoal, { id: "g2", metric: "visits", baseline_value: 1, target_value: 2 }, { id: "g3", metric: null, baseline_value: null, target_value: null }], r(75, 0, 0));
  assertEquals(rows, [{ goal_id: "g1", metric: "seo_score", start: 83, end: 75, target: 90 }]);
});

Deno.test("rationale states last cycle's computed delivery, plainly", () => {
  const delivery = computeDelivery(buildCommitments({ cycleNo: 1, policy: tierPolicy("foundation"), goals: [], readings: r(null, 0, 0) }), r(null, 1, 0));
  assertEquals(deliverySummary(delivery), "0 of 1 commitments met");
  const x = buildRationale({ cycle_no: 1, digest: { delivery } }, [{ change: "post on Tuesdays" }]);
  assertEquals(x.from_cycle_no, 1);
  assertEquals(x.summary.includes("0 of 1 commitments met"), true);
  assertEquals(x.summary.includes("Falling short: publish 4 social posts."), true);
  assertEquals(x.summary.includes("Trying: post on Tuesdays"), true);
  assertEquals(x.evidence, ["cycle 1 posts: 1 of 4 (partial)"]);
  assertEquals(buildRationale(null).from_cycle_no, null);
  assertEquals(buildRationale({ cycle_no: 3, digest: null }).summary.includes("without a commitment record"), true);
});
