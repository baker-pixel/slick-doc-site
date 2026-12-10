import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { countResolved, type PrevFinding, type NowSignal } from "./auditDiff.ts";

const f = (id: string, check_id: string, page: string, scope?: "site"): PrevFinding => ({ id, check_id, pages: [page], scope });
const sig = (url: string, reachable = true, performance: unknown = null): NowSignal => ({ url, reachable, performance });

Deno.test("a finding gone from a page we re-checked is resolved", () => {
  assertEquals(countResolved([f("a", "missing_title", "/x")], new Set(), [sig("/x")]), 1);
});
Deno.test("a finding still present is not resolved", () => {
  assertEquals(countResolved([f("a", "missing_title", "/x")], new Set(["a"]), [sig("/x")]), 0);
});
Deno.test("a page that dropped out of the crawl is not 'fixed'", () => {
  assertEquals(countResolved([f("a", "page_error", "/gone")], new Set(), [sig("/x")]), 0);
});
Deno.test("an unreachable page is not 'fixed'", () => {
  assertEquals(countResolved([f("a", "missing_title", "/x")], new Set(), [sig("/x", false)]), 0);
});
Deno.test("a speed finding is only resolved when speed was measured again", () => {
  assertEquals(countResolved([f("a", "perf_lcp", "/x")], new Set(), [sig("/x", true, null)]), 0);
  assertEquals(countResolved([f("a", "perf_lcp", "/x")], new Set(), [sig("/x", true, { lcp_ms: 1800 })]), 1);
});
Deno.test("a site-wide finding that is gone is resolved", () => {
  assertEquals(countResolved([f("a", "sitemap_missing", "/", "site")], new Set(), []), 1);
});
Deno.test("dismissed findings never count", () => {
  assertEquals(countResolved([{ ...f("a", "missing_title", "/x"), status: "dismissed" }], new Set(), [sig("/x")]), 0);
});
