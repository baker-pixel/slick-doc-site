// Shapes and pure helpers for the client SEO tab.

export interface WpSite {
  id: string;
  site_url: string;
  status: string;
  last_scanned_at: string | null;
  plugin_version: string | null;
  yoast_active: boolean;
  rankmath_active: boolean;
}

export interface WpFix {
  id: string;
  post_id: number | null;
  media_id: number | null;
  page_title: string | null;
  page_url: string | null;
  field: string;
  current_value: string | null;
  suggested_value: string;
  status: string;
  error_message: string | null;
}

export const WP_FIELD_LABELS: Record<string, string> = {
  meta_title: "Meta Title",
  meta_desc: "Meta Description",
  focus_keyword: "Focus Keyword",
  alt_text: "Image Alt Text",
  slug: "URL Slug",
  title: "Page Title",
  canonical: "Canonical URL",
};

// Canonical seo_audits shape written by the seo-audit engine.
export interface Finding {
  id: string;
  status: string;
  check_id: string;
  category: string;
  severity: "critical" | "warning" | "good";
  title: string;
  pages: string[];
  plain_english: string;
  impact: number;
  effort: number;
  wp_applyable: boolean;
}

export interface AuditResult {
  status?: "complete" | "inconclusive";
  reason?: string;
  overall_score?: number;
  subscores?: Record<string, number | null>;
  pages_analyzed?: { url: string; reachable: boolean }[];
  findings?: Finding[];
  action_plan?: string[];
  // resolved_items is absent on audits saved before 2026-12-10: their bare `resolved` count could include
  // issues that only dropped out of the crawl, so it is not shown.
  diff?: { previous_audit_id: string | null; regressed: number; resolved: number; resolved_items?: { check_id: string; plain_english: string; page: string | null }[] };
}

export interface Audit {
  id: string;
  created_at: string;
  status: string;
  score: number | null;
  results: AuditResult | null;
}

// ai_visibility_scores: live, monthly probe of ChatGPT (Claude is switched off for now). Growth+ tiers.
export interface AiVisibilityScore {
  total_score: number;
  mention_rate: number;
  avg_position: number | null;
  computed_at: string;
}

// ai_readiness_scores: free heuristic, recomputed by seo-audit per client; older
// clients may only have the one-time onboarding snapshot.
export interface AiReadinessScore {
  schema_score: number;
  llms_txt_score: number;
  faq_structure_score: number;
  entity_consistency_score: number;
  crawlability_score: number;
  fact_density_score: number;
  total_score: number;
  computed_at: string;
}

// Plain-English copy for every score dimension. Keys match the rubric
// categories the audit engine writes (seoRubric.ts).
export const SCORE_TOOLTIPS: Record<string, { label: string; explain: string }> = {
  technical: {
    label: "Technical",
    explain:
      "The behind-the-scenes setup Google relies on — mobile display tags, canonical links, and structured data. Problems here can make your site harder for Google to trust and understand.",
  },
  on_page: {
    label: "On-Page",
    explain:
      "How well each page is labelled for search engines — the title that appears in Google results, the short description underneath it, and the main heading on each page.",
  },
  performance: {
    label: "Performance",
    explain:
      "How fast your site loads, especially on phones. Slow sites rank lower and lose visitors — Google uses speed as a direct ranking factor.",
  },
  content: {
    label: "Content",
    explain:
      "Whether your pages have enough useful detail. Google ranks pages that genuinely answer questions higher than pages with thin or sparse content.",
  },
  off_page: {
    label: "Off-Page",
    explain:
      "Signals from outside your website, like links from other sites. These build your site's reputation with Google over time.",
  },
};

// Findings that describe a measurement gap, not a problem with the site.
const INFORMATIONAL_CHECKS = new Set(["perf_not_measured", "render_required"]);

export const scoreColor = (s: number) =>
  s >= 70 ? "text-emerald-600" : s >= 50 ? "text-amber-500" : "text-red-500";

export const scoreRingStroke = (s: number) =>
  s >= 70 ? "stroke-emerald-500" : s >= 50 ? "stroke-amber-400" : "stroke-red-500";

export interface GroupedFinding {
  finding: Finding;
  pageCount: number;
  /** Every affected page across the grouped findings, for matching applied fixes. */
  pages: string[];
}

// Findings are stored per page; group by check so each issue shows once with a
// page count instead of repeating for every affected page.
export function groupFindings(findings: Finding[] | undefined): GroupedFinding[] {
  const grouped = new Map<string, GroupedFinding>();
  for (const f of findings ?? []) {
    if (INFORMATIONAL_CHECKS.has(f.check_id)) continue;
    const g = grouped.get(f.check_id);
    if (g) { g.pageCount += f.pages.length; g.pages.push(...f.pages); }
    else grouped.set(f.check_id, { finding: f, pageCount: f.pages.length, pages: [...f.pages] });
  }
  return [...grouped.values()];
}

// One ordered to-do list: critical first, then best impact for the effort.
export function prioritize(groups: GroupedFinding[]): GroupedFinding[] {
  const rank = (g: GroupedFinding) => (g.finding.severity === "critical" ? 0 : 1);
  const value = (g: GroupedFinding) => g.finding.impact / Math.max(g.finding.effort, 1);
  return [...groups].sort((a, b) => rank(a) - rank(b) || value(b) - value(a));
}

// What's working: score dimensions in good shape + progress since last audit.
export function workingWell(result: AuditResult | undefined | null): string[] {
  const out: string[] = [];
  for (const [key, val] of Object.entries(result?.subscores ?? {})) {
    const meta = SCORE_TOOLTIPS[key];
    if (meta && val !== null && val !== undefined && val >= 85) {
      // Speed is only tested on a few important pages, so don't say the whole site is fast.
      out.push(key === "performance"
        ? `The pages we speed-tested load well (${val}/100)`
        : `${meta.label} is in good shape (${val}/100)`);
    }
  }
  for (const it of result?.diff?.resolved_items ?? []) {
    out.push(`No longer found since your last audit: ${it.plain_english.replace(/\.$/, "")}`);
  }
  return out;
}
