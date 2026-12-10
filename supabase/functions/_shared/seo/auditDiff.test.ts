import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { resolvedFindings, type PrevFinding, type NowSignal } from "./auditDiff.ts";

const f = (id: string, check_id: string, page: string, scope?: "site"): PrevFinding =>
  ({ id, check_id, pages: [page], scope, plain_english: `${check_id} text` });
const sig = (url: string, reachable = true, performance: unknown = null): NowSignal => ({ url, reachable, performance });
const run = (prev: PrevFinding[], now: string[], nowChecks: string[], sigs: NowSignal[]) =>
  resolvedFindings(prev, new Set(now), new Set(nowChecks), sigs).map((r) => r.check_id);

Deno.test("a finding gone from a page we re-checked is resolved, and described", () => {
  const r = resolvedFindings([f("a", "missing_title", "/x")], new Set(), new Set(), [sig("/x")]);
  assertEquals(r, [{ check_id: "missing_title", plain_english: "missing_title text", page: "/x" }]);
});
Deno.test("a finding still present is not resolved", () => {
  assertEquals(run([f("a", "missing_title", "/x")], ["a"], ["missing_title"], [sig("/x")]), []);
});
Deno.test("a page that dropped out of the crawl is not 'fixed'", () => {
  assertEquals(run([f("a", "page_error", "/gone")], [], [], [sig("/x")]), []);
});
Deno.test("an unreachable page is not 'fixed'", () => {
  assertEquals(run([f("a", "missing_title", "/x")], [], [], [sig("/x", false)]), []);
});
Deno.test("a speed finding is only resolved when speed was measured again", () => {
  assertEquals(run([f("a", "perf_lcp", "/x")], [], [], [sig("/x", true, null)]), []);
  assertEquals(run([f("a", "perf_lcp", "/x")], [], [], [sig("/x", true, { lcp_ms: 1800 })]), ["perf_lcp"]);
});
Deno.test("a site-wide finding that is gone is resolved", () => {
  assertEquals(run([f("a", "sitemap_missing", "/", "site")], [], [], []), ["sitemap_missing"]);
});
Deno.test("llms.txt re-anchored to a different page is NOT resolved while it is still missing", () => {
  // Old audits keyed it to the first crawled page; the new id keys it to the site.
  assertEquals(run([f("old-page-id", "missing_llms_txt", "/4-9/")], ["site-id"], ["missing_llms_txt"], [sig("/4-9/")]), []);
});
Deno.test("llms.txt really added is resolved", () => {
  assertEquals(run([f("old-page-id", "missing_llms_txt", "/4-9/")], [], [], [sig("/4-9/")]), ["missing_llms_txt"]);
});
Deno.test("dismissed findings never count", () => {
  assertEquals(run([{ ...f("a", "missing_title", "/x"), status: "dismissed" }], [], [], [sig("/x")]), []);
});
