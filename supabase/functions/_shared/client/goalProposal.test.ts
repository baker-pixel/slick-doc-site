// deno-lint-ignore-file no-explicit-any
import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { tierPolicy } from "../billing/tierPolicy.ts";
import { isGoalMetric, readingsFromWindow, validateTarget } from "./goalMetrics.ts";
import { leadsTarget, MAX_PROPOSALS, proposeGoals, SEO_CEILING, seoTarget } from "./goalProposal.ts";

const DUE = "2027-01-03";
const base = (tier: "foundation" | "growth" | "transformation", baselines: any = {}, open: any[] = []) =>
  proposeGoals({ policy: tierPolicy(tier), baselines, open, dueDate: DUE });

Deno.test("seo target closes a quarter of the gap, at least 3 points, capped", () => {
  assertEquals(seoTarget(83), 88); // gap 17 -> ceil(4.25)=5
  assertEquals(seoTarget(77), 83); // gap 23 -> 6
  assertEquals(seoTarget(50), 63); // gap 50 -> 13
  assertEquals(seoTarget(92), 95); // min step 3 would be 95, cap 95
  assertEquals(seoTarget(94), 95); // capped to 95, not 97
  assertEquals(seoTarget(SEO_CEILING), null); // already at the ceiling
  assertEquals(seoTarget(99), null);
});

Deno.test("leads target is a quarter more, at least one more; from zero it is the tier's batch", () => {
  assertEquals(leadsTarget(0, 10), 10);
  assertEquals(leadsTarget(0, 0), 1);
  assertEquals(leadsTarget(4, 10), 5); // ceil(5.0) = 5
  assertEquals(leadsTarget(1, 10), 2); // ceil(1.25)=2
  assertEquals(leadsTarget(40, 10), 50);
});

Deno.test("no SEO goal without a measured score; null is not zero", () => {
  const p = base("transformation", { seo_score: null, posts: 5, leads: 3 });
  assertEquals(p.some((g) => g.metric === "seo_score"), false);
});

Deno.test("a foundation client gets no outreach goal; growth and transformation do", () => {
  assertEquals(base("foundation", { seo_score: 80, posts: 0, leads: 0 }).some((g) => g.metric === "leads"), false);
  assertEquals(base("growth", { seo_score: 80, posts: 0, leads: 0 }).some((g) => g.metric === "leads"), true);
  assertEquals(base("transformation", { seo_score: 80, posts: 0, leads: 0 }).some((g) => g.metric === "leads"), true);
});

Deno.test("the posts goal is the tier's plan, baseline is what published, and none if already met", () => {
  const f = base("foundation", { posts: 1 }).find((g) => g.metric === "posts")!;
  assertEquals(f.target_value, 4);
  assertEquals(f.baseline_value, 1);
  assertEquals(base("foundation", { posts: 4 }).some((g) => g.metric === "posts"), false);
  assertEquals(base("transformation", { posts: 12 }).find((g) => g.metric === "posts")!.target_value, 20);
});

Deno.test("metrics that already have an open goal are never proposed again", () => {
  const p = base("transformation", { seo_score: 83, posts: 0, leads: 0 }, ["seo_score", "leads"]);
  assertEquals(p.map((g) => g.metric), ["posts"]);
});

Deno.test("every proposal carries its evidence, due date and a one-per-engine guarantee", () => {
  const p = base("transformation", { seo_score: 83, posts: 3, leads: 4 });
  assertEquals(p.length, 3);
  assertEquals(new Set(p.map((g) => g.engine)).size, p.length);
  assertEquals(p.length <= MAX_PROPOSALS, true);
  for (const g of p) {
    assertEquals(g.due_date, DUE);
    assertEquals(typeof g.rationale, "string");
    assertEquals((g.evidence as any).tier, "transformation");
    assertEquals(g.target_value > (g.baseline_value ?? 0), true); // goals only go up
  }
});

Deno.test("nothing is proposed for a client with no data and no plan that needs it", () => {
  // foundation, never audited, posts already at plan
  assertEquals(base("foundation", { seo_score: null, posts: 4 }).length, 0);
});

Deno.test("registry: only known metrics are goal metrics", () => {
  assertEquals(isGoalMetric("seo_score"), true);
  assertEquals(isGoalMetric("posts"), true);
  assertEquals(isGoalMetric("leads"), true);
  assertEquals(isGoalMetric("visits"), false);
  assertEquals(isGoalMetric("replies"), false);
  assertEquals(isGoalMetric("constructor"), false); // not fooled by Object.prototype
  assertEquals(isGoalMetric(undefined), false);
});

Deno.test("target validation: numeric, in range, above the baseline", () => {
  assertEquals(validateTarget("seo_score", 83, 90), null);
  assertEquals(validateTarget("seo_score", 83, 83) !== null, true);
  assertEquals(validateTarget("seo_score", 83, 70) !== null, true);
  assertEquals(validateTarget("seo_score", 83, 101) !== null, true);
  assertEquals(validateTarget("seo_score", null, 60), null);
  assertEquals(validateTarget("posts", 3, "10" as any) !== null, true);
  assertEquals(validateTarget("posts", 3, NaN) !== null, true);
  assertEquals(validateTarget("leads", 0, 0) !== null, true);
  assertEquals(validateTarget("leads", 0, 10), null);
});

Deno.test("readings come from one window and distinguish 'no data' from zero", () => {
  const w: any = {
    window: { days: 30 },
    social: { published: 12, by_platform: {} },
    outreach: { leads: 0, opens: 0, clicks: 0, replies: 0 },
    website: { visits: 0 },
    seo: { score_end: null },
  };
  const r = readingsFromWindow(w);
  assertEquals(r.posts, { value: 12, days: 30 });
  assertEquals(r.leads, { value: 0, days: 30 }); // zero leads is a real zero
  assertEquals(r.seo_score, { value: null, days: 30 }); // never audited is NOT zero
  assertEquals(readingsFromWindow(null).posts.value, null);
  assertEquals(readingsFromWindow({ window: { days: 30 } } as any).posts.value, null); // malformed window does not throw
});
