import { assert, assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { runChecks } from "./seoChecks.ts";
import { RUBRIC_VERSION } from "./seoRubric.ts";
import type { PageSignals } from "./seoSignals.ts";

const NOW = Date.UTC(2026, 11, 3);
const DAY = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

const base = (over: Partial<PageSignals> = {}): PageSignals => ({
  url: "https://example.com/blog/post", reachable: true, fetched_via: "render", status_code: 200,
  title: "A reasonably long page title for the post here", meta_description: "x".repeat(150),
  h1_count: 1, word_count: 900, image_count: 0, images_missing_alt: 0, internal_links: 5, external_links: 1,
  has_viewport: true, has_canonical: true, has_schema: true, has_entity_schema: true, has_faq_schema: false, qa_pairs: [],
  has_open_graph: true, looks_like_empty_spa: false, text_sample: "", performance: null,
  page_type: "blog", date_modified: iso(30), date_published: iso(400), has_author: true, may_inject_schema_via_js: false,
  ...over,
});
const ids = (s: PageSignals) => runChecks(s, NOW).map((f) => f.check_id);

Deno.test("rubric is v4", () => assertEquals(RUBRIC_VERSION, "seo-rubric.v4"));

Deno.test("a fresh, dated, attributed article raises nothing new", () => {
  assertEquals(ids(base()), []);
});

Deno.test("stale article is flagged from the newest date, not the publish date", () => {
  assert(ids(base({ date_modified: iso(500) })).includes("stale_content"));
  assert(ids(base({ date_modified: null, date_published: iso(500) })).includes("stale_content"));
  assert(!ids(base({ date_modified: iso(100), date_published: iso(900) })).includes("stale_content"));
});

Deno.test("missing date and missing author are flagged on articles", () => {
  assert(ids(base({ date_modified: null, date_published: null })).includes("missing_date"));
  assert(ids(base({ has_author: false })).includes("missing_author"));
});

Deno.test("non-article pages and pre-existing crawl rows are not judged", () => {
  assertEquals(ids(base({ page_type: "service", date_modified: null, date_published: null, has_author: false })), []);
  // Rows crawled before these signals existed have has_author undefined: skip, never false-flag.
  assertEquals(ids(base({ has_author: undefined, date_modified: undefined, date_published: undefined })), []);
});

Deno.test("INP only flags a poor field measurement", () => {
  const perf = (inp_ms: number | null) => ({ mobile_score: 90, desktop_score: 95, lcp_ms: 1500, cls: 0.01, tbt_ms: 100, inp_ms });
  assert(ids(base({ performance: perf(650) })).includes("perf_inp"));
  assert(!ids(base({ performance: perf(300) })).includes("perf_inp"));
  assert(!ids(base({ performance: perf(null) })).includes("perf_inp"));
});

Deno.test("no schema finding from a plain fetch when a tag manager may inject it", () => {
  const noSchema = { has_entity_schema: false, has_schema: false };
  assert(ids(base({ ...noSchema, fetched_via: "render" })).includes("missing_schema"));
  assert(ids(base({ ...noSchema, fetched_via: "plain", may_inject_schema_via_js: false })).includes("missing_schema"));
  assert(!ids(base({ ...noSchema, fetched_via: "plain", may_inject_schema_via_js: true })).includes("missing_schema"));
  const qa = [{ question: "What?", answer: "That." }, { question: "Why?", answer: "Because." }];
  assert(!ids(base({ qa_pairs: qa, fetched_via: "plain", may_inject_schema_via_js: true })).includes("missing_faq_schema"));
});
