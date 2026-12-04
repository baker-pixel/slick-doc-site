import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { bucketOf, groupActionPlan, orderActionPlan } from "./actionPlan.ts";
import { CHECKS } from "./seoRubric.ts";

const f = (check_id: string) => ({ id: check_id, check_id, impact: CHECKS[check_id].impact, effort: CHECKS[check_id].effort });

Deno.test("indexing blockers come first even when another fix has a better impact/effort ratio", () => {
  const ids = orderActionPlan([f("missing_llms_txt"), f("missing_title"), f("noindex_page"), f("http_not_redirected")]);
  assertEquals(ids[0], "noindex_page");
  assertEquals(ids[1], "http_not_redirected");
});

Deno.test("a missing sitemap now outranks a missing llms.txt", () => {
  assertEquals(bucketOf(f("sitemap_missing")), "quick_wins");
  assertEquals(bucketOf(f("missing_llms_txt")), "quick_wins");
  assertEquals(orderActionPlan([f("missing_llms_txt"), f("sitemap_missing")]), ["sitemap_missing", "missing_llms_txt"]);
});

Deno.test("buckets: blocker, high impact, quick win, long term", () => {
  assertEquals(bucketOf(f("page_error")), "fix_first");
  assertEquals(bucketOf(f("perf_lcp")), "high_impact");
  assertEquals(bucketOf(f("missing_date")), "quick_wins");
  assertEquals(bucketOf(f("thin_content")), "long_term");
});

Deno.test("grouping keeps bucket order and drops empty buckets", () => {
  const g = groupActionPlan([f("thin_content"), f("noindex_page"), f("missing_date")]);
  assertEquals(g.map((x) => x.bucket), ["fix_first", "quick_wins", "long_term"]);
});

Deno.test("ties keep input order", () => {
  const a = { id: "a", check_id: "missing_date", impact: 2, effort: 1 };
  const b = { id: "b", check_id: "missing_date", impact: 2, effort: 1 };
  assertEquals(orderActionPlan([a, b]), ["a", "b"]);
  assertEquals(orderActionPlan([b, a]), ["b", "a"]);
});
