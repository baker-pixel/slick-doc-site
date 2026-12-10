// SEO scoring rubric (architecture v2, §04/§05).
//
// Impact and effort are FIXED per check, not eyeballed by an LLM -- so a "4"
// in one audit means the same as a "4" in another, and the impact/effort
// ranking is reproducible and debuggable. Bump RUBRIC_VERSION whenever these
// anchors change; scores are only comparable within one version.

// v2: a category with no checks in the catalog (off_page today) is "not measured"
// (null) instead of scoring a free 100 on every page. v1 scores ran ~10% high.
// v3: crawl-health checks (status, noindex, canonical, redirects, mixed content,
// sitemap, HTTPS, host variants, broken links, duplicate titles/meta). Site-wide
// checks (scope: "site") deduct once from their category instead of per page.
// v4: freshness (stale_content, missing_date), authorship (missing_author) on blog/article pages,
// and INP (perf_inp, field data only). Content scores on sites with blogs can move; compare within a version.
// v5: heading order (heading_skip), title/H1 agreement (title_h1_mismatch) and business schema with no
// phone or address (weak_local_schema). New warnings deduct like any other, so on-page scores can drop a little.
export const RUBRIC_VERSION = "seo-rubric.v5";

export type SeoCategory = "technical" | "on_page" | "performance" | "content" | "off_page";
export type Severity = "critical" | "warning" | "good";

export interface CheckDef {
  id: string;
  category: SeoCategory;
  title: string;
  severity: Severity;
  impact: 1 | 2 | 3 | 4 | 5;   // how much fixing it moves the needle
  effort: 1 | 2 | 3 | 4 | 5;   // how hard the fix is (1 = trivial)
  wp_applyable: boolean;        // can the WordPress plugin apply it?
  /** "site" = one finding for the whole site; deducts once from its category, not per page. */
  scope?: "site";
  /** Maps to apply-fix-to-wordpress field types when wp_applyable. */
  fixType?: string;
  /** True when the problem stops Google indexing or reaching the page at all. Goes first in the action plan. */
  blocksIndexing?: true;
}

// The catalog. Objective, signal-driven checks -- each fires deterministically
// from a raw signal, so every finding carries the evidence that produced it.
export const CHECKS: Record<string, CheckDef> = {
  missing_title:        { id: "missing_title", category: "on_page", title: "Missing page title", severity: "critical", impact: 5, effort: 1, wp_applyable: true, fixType: "wp_meta_title" },
  title_too_short:      { id: "title_too_short", category: "on_page", title: "Title tag too short", severity: "warning", impact: 3, effort: 1, wp_applyable: true, fixType: "wp_meta_title" },
  title_too_long:       { id: "title_too_long", category: "on_page", title: "Title tag too long", severity: "warning", impact: 2, effort: 1, wp_applyable: true, fixType: "wp_meta_title" },
  missing_meta_desc:    { id: "missing_meta_desc", category: "on_page", title: "Missing meta description", severity: "critical", impact: 4, effort: 1, wp_applyable: true, fixType: "wp_meta_description" },
  meta_desc_length:     { id: "meta_desc_length", category: "on_page", title: "Meta description length off", severity: "warning", impact: 2, effort: 1, wp_applyable: true, fixType: "wp_meta_description" },
  missing_h1:           { id: "missing_h1", category: "on_page", title: "Missing H1 heading", severity: "critical", impact: 4, effort: 2, wp_applyable: false },
  multiple_h1:          { id: "multiple_h1", category: "on_page", title: "Multiple H1 headings", severity: "warning", impact: 2, effort: 2, wp_applyable: false },
  images_missing_alt:   { id: "images_missing_alt", category: "on_page", title: "Images missing alt text", severity: "warning", impact: 3, effort: 2, wp_applyable: true, fixType: "wp_image_alt" },
  missing_canonical:    { id: "missing_canonical", category: "technical", title: "Missing canonical tag", severity: "warning", impact: 3, effort: 1, wp_applyable: true, fixType: "wp_canonical" },
  missing_schema:       { id: "missing_schema", category: "technical", title: "No structured data (schema.org)", severity: "warning", impact: 3, effort: 3, wp_applyable: true, fixType: "wp_schema_jsonld" },
  missing_faq_schema:   { id: "missing_faq_schema", category: "technical", title: "On-page Q&A not marked up as FAQPage schema", severity: "warning", impact: 3, effort: 2, wp_applyable: true, fixType: "wp_faq_jsonld" },
  missing_llms_txt:     { id: "missing_llms_txt", category: "technical", title: "No llms.txt file", severity: "warning", impact: 2, effort: 1, wp_applyable: true, fixType: "wp_llms_txt" },
  missing_viewport:     { id: "missing_viewport", category: "technical", title: "Missing mobile viewport tag", severity: "critical", impact: 4, effort: 1, wp_applyable: false },
  missing_open_graph:   { id: "missing_open_graph", category: "technical", title: "Missing Open Graph tags", severity: "warning", impact: 2, effort: 2, wp_applyable: false },
  heading_skip:         { id: "heading_skip", category: "on_page", title: "Headings skip a level", severity: "warning", impact: 1, effort: 2, wp_applyable: false },
  title_h1_mismatch:    { id: "title_h1_mismatch", category: "on_page", title: "Title and main heading are about different things", severity: "warning", impact: 2, effort: 1, wp_applyable: false },
  weak_local_schema:    { id: "weak_local_schema", category: "technical", title: "Business schema has no phone or address", severity: "warning", impact: 2, effort: 1, wp_applyable: false },
  thin_content:         { id: "thin_content", category: "content", title: "Thin content", severity: "warning", impact: 3, effort: 4, wp_applyable: false },
  perf_poor:            { id: "perf_poor", category: "performance", title: "Poor page performance", severity: "critical", impact: 5, effort: 4, wp_applyable: false },
  perf_lcp:             { id: "perf_lcp", category: "performance", title: "Slow largest contentful paint (LCP)", severity: "critical", impact: 4, effort: 4, wp_applyable: false },
  perf_cls:             { id: "perf_cls", category: "performance", title: "High layout shift (CLS)", severity: "warning", impact: 3, effort: 3, wp_applyable: false },
  perf_inp:             { id: "perf_inp", category: "performance", title: "Slow response to taps and clicks (INP)", severity: "warning", impact: 3, effort: 4, wp_applyable: false },
  stale_content:        { id: "stale_content", category: "content", title: "Article not updated in over a year", severity: "warning", impact: 3, effort: 3, wp_applyable: false },
  missing_date:         { id: "missing_date", category: "content", title: "Article shows no publish or update date", severity: "warning", impact: 2, effort: 1, wp_applyable: false },
  missing_author:       { id: "missing_author", category: "content", title: "Article has no named author", severity: "warning", impact: 2, effort: 2, wp_applyable: false },
  perf_not_measured:    { id: "perf_not_measured", category: "performance", title: "Performance not measured", severity: "warning", impact: 1, effort: 1, wp_applyable: false },
  // ── Crawl health (v3). Deterministic; fixes are manual, so none are wp_applyable. ──
  page_error:           { id: "page_error", category: "technical", title: "Page returns an error", severity: "critical", impact: 5, effort: 3, wp_applyable: false, blocksIndexing: true },
  noindex_page:         { id: "noindex_page", category: "technical", title: "Page is blocked from Google (noindex)", severity: "critical", impact: 5, effort: 1, wp_applyable: false, blocksIndexing: true },
  canonical_mismatch:   { id: "canonical_mismatch", category: "technical", title: "Canonical points to a different page", severity: "warning", impact: 3, effort: 2, wp_applyable: false },
  redirect_chain:       { id: "redirect_chain", category: "technical", title: "Redirect chain or loop", severity: "warning", impact: 2, effort: 2, wp_applyable: false },
  mixed_content:        { id: "mixed_content", category: "technical", title: "Insecure (http) files on a secure page", severity: "warning", impact: 3, effort: 2, wp_applyable: false },
  http_not_redirected:  { id: "http_not_redirected", category: "technical", title: "Site does not force HTTPS", severity: "critical", impact: 4, effort: 2, wp_applyable: false, scope: "site", blocksIndexing: true },
  host_split:           { id: "host_split", category: "technical", title: "www and non-www both load as separate sites", severity: "warning", impact: 3, effort: 2, wp_applyable: false, scope: "site" },
  sitemap_missing:      { id: "sitemap_missing", category: "technical", title: "No XML sitemap found", severity: "warning", impact: 3, effort: 2, wp_applyable: false, scope: "site" },
  sitemap_bad_urls:     { id: "sitemap_bad_urls", category: "technical", title: "Sitemap lists pages Google can't use", severity: "warning", impact: 3, effort: 2, wp_applyable: false, scope: "site" },
  broken_internal_links:{ id: "broken_internal_links", category: "technical", title: "Broken internal links", severity: "warning", impact: 3, effort: 2, wp_applyable: false, scope: "site" },
  orphan_pages:         { id: "orphan_pages", category: "technical", title: "Pages no other page links to", severity: "warning", impact: 2, effort: 2, wp_applyable: false, scope: "site" },
  duplicate_titles:     { id: "duplicate_titles", category: "on_page", title: "Several pages share the same title", severity: "warning", impact: 3, effort: 2, wp_applyable: false, scope: "site" },
  duplicate_meta:       { id: "duplicate_meta", category: "on_page", title: "Several pages share the same meta description", severity: "warning", impact: 2, effort: 2, wp_applyable: false, scope: "site" },
  render_required:      { id: "render_required", category: "technical", title: "Page needs JavaScript to render", severity: "warning", impact: 3, effort: 3, wp_applyable: false },
};

// Subscore = 100 minus severity deductions within a category, scored PER PAGE
// then averaged across pages -- so the same issue on every page of a 12-page
// site doesn't sum to zero; it reflects average page health.
const SEVERITY_DEDUCTION: Record<Severity, number> = { critical: 22, warning: 10, good: 0 };
const CATEGORY_WEIGHT: Record<SeoCategory, number> = {
  technical: 0.25, on_page: 0.25, performance: 0.25, content: 0.15, off_page: 0.10,
};
// Informational findings never deduct -- "not measured" / "needs JS" describe
// a coverage gap, not a defect. They surface as findings, not as a low score.
const INFORMATIONAL = new Set(["perf_not_measured", "render_required"]);

export interface ScorableFinding { category: SeoCategory; severity: Severity; check_id: string; page: string; site?: boolean; }

export function computeScores(
  findings: ScorableFinding[],
  opts: { pages: string[]; performancePages: string[] },
): { overall_score: number; subscores: Record<SeoCategory, number | null> } {
  const cats = Object.keys(CATEGORY_WEIGHT) as SeoCategory[];
  const pages = opts.pages.length ? opts.pages : [...new Set(findings.map((f) => f.page))];

  // Only categories the catalog can actually flag are scored. A category with
  // no checks would otherwise read 100 for every page and inflate the total.
  const measurable = new Set(Object.values(CHECKS).map((c) => c.category));

  const subscores = {} as Record<SeoCategory, number | null>;
  for (const cat of cats) {
    if (!measurable.has(cat)) { subscores[cat] = null; continue; }
    // Performance is sampled, not run on every page -- average it ONLY over
    // the pages actually measured, so a genuinely slow site isn't diluted by
    // pages we never tested. No measured pages = "not measured" (null).
    const scope = cat === "performance" ? opts.performancePages : pages;
    if (scope.length === 0) { subscores[cat] = null; continue; }
    let total = 0;
    for (const page of scope) {
      const deduction = findings
        .filter((f) => !f.site && f.category === cat && f.page === page && !INFORMATIONAL.has(f.check_id))
        .reduce((sum, f) => sum + SEVERITY_DEDUCTION[f.severity], 0);
      total += Math.max(0, 100 - deduction);
    }
    // Site-wide findings (sitemap, HTTPS, broken links...) hit the whole site
    // once, so they come off the category after the per-page average rather
    // than being diluted across pages.
    const siteDeduction = findings
      .filter((f) => f.site && f.category === cat && !INFORMATIONAL.has(f.check_id))
      .reduce((sum, f) => sum + SEVERITY_DEDUCTION[f.severity], 0);
    subscores[cat] = Math.max(0, Math.round(total / scope.length) - siteDeduction);
  }

  // Overall = weighted blend over MEASURED categories only, renormalized so a
  // missing dimension doesn't drag the total toward zero.
  let weighted = 0, weightSum = 0;
  for (const cat of cats) {
    const s = subscores[cat];
    if (s === null) continue;
    weighted += s * CATEGORY_WEIGHT[cat];
    weightSum += CATEGORY_WEIGHT[cat];
  }
  const overall = weightSum > 0 ? Math.round(weighted / weightSum) : 0;
  return { overall_score: overall, subscores };
}
