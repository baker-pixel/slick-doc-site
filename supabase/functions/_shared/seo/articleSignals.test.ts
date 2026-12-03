import { assert, assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { parseArticleSignals, plausibleDate } from "./articleSignals.ts";

const NOW = Date.UTC(2026, 11, 3);

Deno.test("reads dates and author from Article JSON-LD", () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":"Article","datePublished":"2024-01-10","dateModified":"2024-06-01T10:00:00Z","author":{"@type":"Person","name":"Sam Lee"}}]}</script>`;
  const s = parseArticleSignals(html, NOW);
  assertEquals(s.date_modified, "2024-06-01T10:00:00.000Z");
  assertEquals(s.date_published, "2024-01-10T00:00:00.000Z");
  assert(s.has_author);
});

Deno.test("falls back to meta tags, itemprop and a time element", () => {
  assertEquals(parseArticleSignals(`<meta property="article:modified_time" content="2025-03-02T00:00:00Z">`, NOW).date_modified, "2025-03-02T00:00:00.000Z");
  assertEquals(parseArticleSignals(`<meta content="2023-05-05" property="article:published_time">`, NOW).date_published, "2023-05-05T00:00:00.000Z");
  assertEquals(parseArticleSignals(`<article><time datetime="2022-09-09">Sep 9</time><p>hi</p></article>`, NOW).date_published, "2022-09-09T00:00:00.000Z");
});

Deno.test("no dates and no author on a bare page", () => {
  const s = parseArticleSignals("<html><body><p>hello</p></body></html>", NOW);
  assertEquals(s, { date_modified: null, date_published: null, has_author: false, may_inject_schema_via_js: false });
});

Deno.test("detects authors from meta, rel=author and byline classes", () => {
  assert(parseArticleSignals(`<meta name="author" content="Dana Cruz">`, NOW).has_author);
  assert(parseArticleSignals(`<a rel="author" href="/dana">Dana</a>`, NOW).has_author);
  assert(parseArticleSignals(`<span class="post-meta byline">By Dana</span>`, NOW).has_author);
  assert(!parseArticleSignals(`<meta name="author" content="">`, NOW).has_author);
});

Deno.test("implausible dates are ignored", () => {
  assertEquals(plausibleDate("1970-01-01", NOW), null);
  assertEquals(plausibleDate("2031-01-01", NOW), null);
  assertEquals(plausibleDate("not a date", NOW), null);
  assertEquals(plausibleDate(undefined, NOW), null);
});

Deno.test("flags a tag manager that can inject schema", () => {
  assert(parseArticleSignals(`<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC123"></script>`, NOW).may_inject_schema_via_js);
  assert(!parseArticleSignals(`<script src="/app.js"></script>`, NOW).may_inject_schema_via_js);
});
