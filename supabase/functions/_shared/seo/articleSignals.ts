// Freshness and authorship signals for article-style pages, plus a "schema may be
// injected by JavaScript" hint. Pure (HTML in, plain data out) so it is unit tested.
//
// Source: marketingskills `ai-seo` (freshness: dated content refreshed regularly;
// authority: named authors) and `seo-audit` (static fetches cannot see JSON-LD that a
// tag manager injects, so "no schema" from a plain fetch can be a false finding).

export interface ArticleSignals {
  /** Newest modified date found (ISO), else null. */
  date_modified: string | null;
  /** Published date found (ISO), else null. */
  date_published: string | null;
  /** A named author is declared (JSON-LD author, meta author, rel=author, itemprop, or a byline element). */
  has_author: boolean;
  /** The page loads a tag manager, which can inject JSON-LD a plain fetch never sees. */
  may_inject_schema_via_js: boolean;
}

function jsonLdItems(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    out.push(o);
    if (Array.isArray(o["@graph"])) visit(o["@graph"]);
  };
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(m[1].trim())); } catch { /* malformed block: skip it */ }
  }
  return out;
}

/** An ISO string for a plausible date (1995 up to tomorrow), else null. */
export function plausibleDate(raw: unknown, now = Date.now()): string | null {
  if (typeof raw !== "string" || raw.trim().length < 8) return null;
  const t = Date.parse(raw.trim());
  if (!Number.isFinite(t)) return null;
  if (t < Date.UTC(1995, 0, 1) || t > now + 86_400_000) return null;
  return new Date(t).toISOString();
}

const metaContent = (html: string, attr: "property" | "name", key: string): string[] => {
  const out: string[] = [];
  const re = new RegExp(`<meta[^>]*${attr}=["']${key}["'][^>]*>`, "gi");
  for (const tag of html.match(re) ?? []) {
    const c = tag.match(/content=["']([^"']*)["']/i)?.[1];
    if (c) out.push(c);
  }
  return out;
};

export function parseArticleSignals(html: string, now = Date.now()): ArticleSignals {
  const items = jsonLdItems(html);

  const modified: string[] = [];
  const published: string[] = [];
  const push = (arr: string[], v: unknown) => { const d = plausibleDate(v, now); if (d) arr.push(d); };

  for (const it of items) {
    push(modified, it["dateModified"]);
    push(published, it["datePublished"]);
  }
  for (const c of metaContent(html, "property", "article:modified_time")) push(modified, c);
  for (const c of metaContent(html, "property", "og:updated_time")) push(modified, c);
  for (const c of metaContent(html, "property", "article:published_time")) push(published, c);
  for (const m of html.matchAll(/itemprop=["']dateModified["'][^>]*(?:content|datetime)=["']([^"']+)["']/gi)) push(modified, m[1]);
  for (const m of html.matchAll(/itemprop=["']datePublished["'][^>]*(?:content|datetime)=["']([^"']+)["']/gi)) push(published, m[1]);
  // A visible <time datetime> inside the article is a fair published-date fallback.
  if (published.length === 0) {
    const article = html.match(/<article\b[\s\S]*?<\/article>/i)?.[0] ?? "";
    const t = article.match(/<time\b[^>]*datetime=["']([^"']+)["']/i)?.[1];
    if (t) push(published, t);
  }

  const has_author =
    items.some((it) => !!it["author"]) ||
    metaContent(html, "name", "author").some((c) => c.trim().length > 1) ||
    /rel=["'][^"']*\bauthor\b[^"']*["']/i.test(html) ||
    /itemprop=["']author["']/i.test(html) ||
    /class=["'][^"']*\b(?:byline|post-author|entry-author|author-name|article-author)\b/i.test(html);

  return {
    date_modified: modified.length ? modified.sort().at(-1)! : null,
    date_published: published.length ? published.sort()[0] : null,
    has_author,
    may_inject_schema_via_js: /googletagmanager\.com\/gtm\.(?:js|start)|\bGTM-[A-Z0-9]{4,}\b/.test(html),
  };
}
