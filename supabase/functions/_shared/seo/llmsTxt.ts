// Deterministic llms.txt generation for the AEO "missing_llms_txt" fix.
// No LLM call -- built only from facts already on file (business name, url,
// context_profile business_summary) plus the page titles this audit's own
// crawl actually found, so it can't invent a page or a description.
//
// A crawl finds everything, and most of it is not what a summary of the site
// should point an AI tool at: date and category archives, author pages, paged
// listings, thank-you pages, query-string duplicates. selectLlmsPages keeps the
// pages that describe the business and drops the rest.

export interface LlmsTxtFacts {
  name: string;
  url: string;
  description?: string | null;
  pages: { title: string; url: string }[];
}

/** Enough to describe a site; more just dilutes it. */
export const MAX_LLMS_PAGES = 25;

// Path shapes that are archives, utility or transactional pages, never "what the business is".
const EXCLUDED_PATH = [
  /\/\d{4}(\/\d{1,2})?\/?$/,                 // /2019/03/  date archives
  /\/(category|categories|tag|tags|author|authors|archive|archives)(\/|$)/,
  /\/page\/\d+/,                             // paged listings
  /\/(feed|wp-json|wp-admin|wp-login|wp-content)(\/|$)/,
  /\/(thank-?you|thanks|confirmation|confirmed|success)(\/|$|-)/,
  /\/(cart|checkout|my-account|account|login|log-in|sign-?in|register|search)(\/|$)/,
  /\/(privacy|privacy-policy|terms|terms-of-service|terms-and-conditions|cookie|cookies|disclaimer|sitemap)(\/|$|-)/,
  /(-|\/)compliance(-form)?(\/|$)/,
];
const EXCLUDED_TITLE = [/\barchives?\b/i, /\bpage \d+ of \d+\b/i, /\bthank you\b/i];

function normalize(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u;
  } catch {
    return null;
  }
}

/** "Platform - Innermetrix" -> "Platform". Leaves a title alone if stripping would empty it. */
function cleanTitle(title: string, siteName: string): string {
  const t = title.trim().replace(/\s+/g, " ");
  const name = siteName.trim().toLowerCase();
  if (!name) return t;
  for (const sep of [" - ", " | ", " – ", " — ", " · "]) {
    const i = t.toLowerCase().lastIndexOf(sep + name);
    if (i > 0 && t.length === i + sep.length + name.length) return t.slice(0, i).trim();
  }
  return t;
}

/** The pages worth listing: homepage first, then the shallowest distinct content pages, capped. */
export function selectLlmsPages(
  pages: { title: string; url: string }[],
  siteName = "",
  max = MAX_LLMS_PAGES,
): { title: string; url: string }[] {
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const kept: { title: string; url: string; depth: number; order: number; home: boolean }[] = [];

  pages.forEach((p, order) => {
    const u = normalize(p.url);
    if (!u) return;
    if (u.search) return; // ?et_blog, ?page=2 ... variants of a page already listed
    const path = u.pathname.toLowerCase();
    if (EXCLUDED_PATH.some((re) => re.test(path))) return;
    const title = cleanTitle(p.title || "", siteName);
    if (!title && path !== "/") return;
    if (EXCLUDED_TITLE.some((re) => re.test(title))) return;

    const key = `${u.origin}${path.replace(/\/+$/, "") || "/"}`;
    const titleKey = title.toLowerCase();
    if (seenUrls.has(key) || (titleKey && seenTitles.has(titleKey))) return;
    seenUrls.add(key);
    if (titleKey) seenTitles.add(titleKey);

    const segments = path.split("/").filter(Boolean);
    kept.push({
      title: title || u.hostname,
      url: u.origin + (path === "/" ? "/" : u.pathname),
      depth: segments.length,
      order,
      home: segments.length === 0,
    });
  });

  // Homepage, then top-level pages before deep ones; crawl order breaks ties.
  kept.sort((a, b) => Number(b.home) - Number(a.home) || a.depth - b.depth || a.order - b.order);
  return kept.slice(0, max).map(({ title, url }) => ({ title, url }));
}

export function buildLlmsTxt(facts: LlmsTxtFacts): string {
  const lines: string[] = [`# ${facts.name}`, "", `> ${facts.description || `${facts.name} -- ${facts.url}`}`];
  const pages = selectLlmsPages(facts.pages, facts.name);
  if (pages.length) {
    lines.push("", "## Pages", "");
    for (const p of pages) {
      lines.push(`- [${p.title || p.url}](${p.url})`);
    }
  }
  return lines.join("\n") + "\n";
}
