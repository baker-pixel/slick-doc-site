// Whole-page regression cases for the SEO checks: real HTML in fixtures/, run through the
// same parse + check path the audit uses, asserting the findings a person would expect.
// Modelled on the `evals/` in marketingskills seo-audit, whose assertions include "must not
// report schema from a plain fetch alone". To add a case: drop an .html file in fixtures/ and
// add a row below. A false positive a client reported belongs here first.
import { assert } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { parseOnPage } from "./seoSignals.ts";
import { runChecks } from "./seoChecks.ts";

const NOW = Date.UTC(2026, 11, 3);
const URL_ = "https://summit.example/";

function findings(file: string, via: "render" | "plain", over: Record<string, unknown> = {}): string[] {
  const html = Deno.readTextFileSync(new URL(`./fixtures/${file}.html`, import.meta.url));
  // deno-lint-ignore no-explicit-any
  const s: any = { url: URL_, reachable: true, fetched_via: via, status_code: 200, performance: null, ...parseOnPage(html, URL_), ...over };
  return runChecks(s, NOW).map((f) => f.check_id);
}

interface Case { name: string; file: string; via: "render" | "plain"; over?: Record<string, unknown>; has?: string[]; lacks?: string[]; exactly?: string[] }

const CASES: Case[] = [
  { name: "a healthy local-business page raises nothing", file: "healthy-local-business", via: "render", exactly: [] },
  { name: "a plain fetch of a tag-manager page never claims schema is missing", file: "js-injected-schema", via: "plain", lacks: ["missing_schema", "missing_faq_schema"] },
  { name: "a rendered page with no schema does get flagged", file: "js-injected-schema", via: "render", has: ["missing_schema"] },
  { name: "an unrendered SPA shell is reported as needing JS, and never as missing schema", file: "empty-spa-shell", via: "plain", has: ["render_required"], lacks: ["missing_schema", "missing_faq_schema"] },
  { name: "a noindex home page is a critical finding", file: "noindex-home", via: "render", has: ["noindex_page"] },
  { name: "a bare page is flagged on the basics", file: "bare-page", via: "render", has: ["missing_title", "missing_meta_desc", "missing_h1", "missing_viewport", "images_missing_alt"] },
  { name: "a 404 reports only the error, nothing about its content", file: "bare-page", via: "render", over: { status_code: 404, probe_status: 404 }, exactly: ["page_error"] },
  { name: "an unreachable page reports needs-JS only, and does not invent on-page findings", file: "bare-page", via: "render", over: { reachable: false }, exactly: ["render_required"] },
  { name: "business schema with no phone or address, a skipped heading level and a title unrelated to the H1 are each flagged (nav headings ignored)", file: "weak-local-skips", via: "render", has: ["weak_local_schema", "heading_skip", "title_h1_mismatch"] },
  { name: "an unrendered SPA shell reports only that it needs JS: its head is the shell's, so no title, meta, canonical or social-tag findings", file: "empty-spa-shell", via: "plain", exactly: ["render_required"] },
  { name: "the same shell read after rendering is judged on its head like any page", file: "empty-spa-shell", via: "render", has: ["render_required", "title_too_short", "missing_meta_desc", "missing_canonical"] },
  { name: "performance not measured is informational, not a failure", file: "healthy-local-business", via: "render", over: { performance: null }, lacks: ["perf_poor", "perf_lcp", "perf_cls", "perf_inp"] },
];

for (const c of CASES) {
  Deno.test(`fixture: ${c.name}`, () => {
    const got = findings(c.file, c.via, c.over);
    for (const id of c.has ?? []) assert(got.includes(id), `expected ${id}, got [${got}]`);
    for (const id of c.lacks ?? []) assert(!got.includes(id), `did not expect ${id}, got [${got}]`);
    if (c.exactly) assert(JSON.stringify([...got].sort()) === JSON.stringify([...c.exactly].sort()), `expected exactly [${c.exactly}], got [${got}]`);
  });
}
