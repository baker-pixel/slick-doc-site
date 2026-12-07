// A client's knowledge map: what the business offers (services), where the website covers it (pages) and
// what we have posted about it (topics), joined by edges that carry the words that matched. Pure and
// deterministic, computed on read from tables that already exist, so it cannot go stale and invents nothing.
// Matching is by shared words, not understanding: every edge shows its matched words so a person can judge it,
// and the answers it gives are coverage questions ("which service has no page?"), not claims about quality.

const STOP = new Set(("a an and are as at be by for from in into is it its of on or our that the their this to via we with your you " +
  "like including include includes such using use used sent send get got has have can will new more most all any each other").split(" "));
// Words that describe every service and so match everything.
const GENERIC = new Set("service services feature features tool tools platform solution solutions management insight insights support offer offers app apps system systems based info information".split(" "));

/** Lowercased content words, lightly stemmed, without filler. Order is not kept; duplicates are dropped. */
export function tokens(text: unknown): string[] {
  const out = new Set<string>();
  for (const raw of String(text ?? "").toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw) || GENERIC.has(raw)) continue;
    let t = raw;
    if (t.length > 5 && t.endsWith("ing")) t = t.slice(0, -3);
    else if (t.length > 4 && t.endsWith("ies")) t = t.slice(0, -3) + "y";
    else if (t.length > 4 && t.endsWith("es")) t = t.slice(0, -2);
    else if (t.length > 4 && t.endsWith("ed")) t = t.slice(0, -2);
    else if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
    out.add(t);
  }
  return [...out];
}

/** Words of `needle` found in `hay`, and whether that is enough: all of one word, else at least half (minimum two). */
export function matchWords(needle: string[], hay: Set<string>): { ok: boolean; matched: string[] } {
  if (needle.length === 0) return { ok: false, matched: [] };
  const matched = needle.filter((t) => hay.has(t));
  const need = needle.length === 1 ? 1 : Math.max(2, Math.ceil(needle.length / 2));
  return { ok: matched.length >= need, matched };
}

/** At least one shared word, but not enough for matchWords: a hint, never a claim. */
export function partialWords(needle: string[], hay: Set<string>): string[] {
  return needle.filter((t) => hay.has(t));
}

/** Pages of the product itself (sign-in, admin screens), not marketing pages: they never count as coverage. */
const APP_PAGE = /(^|[\s/])(admin|login|log in|sign in|signin|signup|sign up|register|dashboard|account|setup|settings|checkout|cart|password|reset)([\s/]|$)/i;

export interface PageIn { url: string; title: string | null; page_type: string | null; text: string | null }
export interface TopicIn { topic: string; published: number; scheduled: number; last_at: string | null }

export interface Edge { from: string; to: string; kind: "covers" | "possibly" | "mentions" | "about"; matched: string[] }
export interface ServiceCoverage {
  service: string;
  /** pages whose title or address names the service */
  pages: { url: string; title: string | null; matched: string[] }[];
  /** pages whose title or address shares some of its words, not enough to say they cover it */
  possible: { url: string; title: string | null; matched: string[] }[];
  /** pages that only mention it in their text */
  mentions: number;
  topics: number;
  published: number;
  last_posted_at: string | null;
}
export interface KnowledgeMap {
  services: ServiceCoverage[];
  topics_unmatched: { topic: string; published: number }[];
  gaps: { services_without_page: string[]; services_never_posted: string[]; services_not_posted_since: string[] };
  counts: { services: number; pages: number; topics: number; edges: number };
  /** The site gave too little text to judge coverage (a one-page app, or every page sharing a title). Gaps are then not trustworthy. */
  thin_site: boolean;
  edges: Edge[];
}

const TEXT_CAP = 20_000;
const MAX_PAGES_PER_SERVICE = 5;

export function buildKnowledgeMap(input: { services: string[]; pages: PageIn[]; topics: TopicIn[]; now?: number; staleDays?: number }): KnowledgeMap {
  const now = input.now ?? Date.now();
  const staleMs = (input.staleDays ?? 90) * 86_400_000;
  const seen = new Set<string>();
  const services = input.services.map((s) => String(s ?? "").replace(/\s+/g, " ").trim()).filter((s) => {
    const k = s.toLowerCase();
    if (!s || seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // Page word sets: title+address are strong (the page is about it); body is a mention.
  const marketing = input.pages.filter((p) => {
    let path = p.url;
    try { path = new URL(p.url).pathname; } catch { /* keep the raw url */ }
    return !APP_PAGE.test(`${p.title ?? ""} ${path.replace(/[-_]+/g, " ")}`);
  });
  const pages = marketing.map((p) => {
    let path = "";
    try { path = new URL(p.url).pathname.replace(/[-_/]+/g, " "); } catch { path = p.url; }
    return { p, head: new Set(tokens(`${p.title ?? ""} ${path}`)), body: new Set(tokens(String(p.text ?? "").slice(0, TEXT_CAP))) };
  });
  const topicSets = input.topics.map((t) => ({ t, words: new Set(tokens(t.topic)) }));

  const edges: Edge[] = [];
  const coverage: ServiceCoverage[] = [];
  const topicHit = new Set<string>();

  for (const service of services) {
    const needle = tokens(service);
    const row: ServiceCoverage = { service, pages: [], possible: [], mentions: 0, topics: 0, published: 0, last_posted_at: null };

    for (const pg of pages) {
      const strong = matchWords(needle, pg.head);
      if (strong.ok) {
        row.pages.push({ url: pg.p.url, title: pg.p.title, matched: strong.matched });
        edges.push({ from: service, to: pg.p.url, kind: "covers", matched: strong.matched });
        continue;
      }
      const hint = partialWords(needle, pg.head);
      if (hint.length > 0) { row.possible.push({ url: pg.p.url, title: pg.p.title, matched: hint }); edges.push({ from: service, to: pg.p.url, kind: "possibly", matched: hint }); continue; }
      const weak = matchWords(needle, pg.body);
      if (weak.ok) { row.mentions++; edges.push({ from: service, to: pg.p.url, kind: "mentions", matched: weak.matched }); }
    }
    for (const ts of topicSets) {
      const m = matchWords(needle, ts.words);
      if (!m.ok) continue;
      row.topics++;
      row.published += ts.t.published;
      if (ts.t.last_at && (!row.last_posted_at || Date.parse(ts.t.last_at) > Date.parse(row.last_posted_at))) row.last_posted_at = ts.t.last_at;
      topicHit.add(ts.t.topic);
      edges.push({ from: service, to: `topic:${ts.t.topic}`, kind: "about", matched: m.matched });
    }
    row.pages = row.pages.slice(0, MAX_PAGES_PER_SERVICE);
    row.possible = row.possible.slice(0, MAX_PAGES_PER_SERVICE);
    coverage.push(row);
  }

  const posted = (c: ServiceCoverage) => c.published > 0;
  return {
    services: coverage,
    topics_unmatched: input.topics.filter((t) => !topicHit.has(t.topic)).map((t) => ({ topic: t.topic, published: t.published })),
    gaps: {
      services_without_page: coverage.filter((c) => c.pages.length === 0 && c.possible.length === 0).map((c) => c.service),
      services_never_posted: coverage.filter((c) => !posted(c)).map((c) => c.service),
      services_not_posted_since: coverage.filter((c) => posted(c) && c.last_posted_at !== null && now - Date.parse(c.last_posted_at) > staleMs).map((c) => c.service),
    },
    counts: { services: services.length, pages: input.pages.length, topics: input.topics.length, edges: edges.length },
    thin_site: isThin(input.pages),
    edges,
  };
}

/** Too little to judge from: most pages share a title, or the typical page has almost no text. */
export function isThin(pages: PageIn[]): boolean {
  if (pages.length === 0) return false;
  const titles = new Set(pages.map((p) => String(p.title ?? "").trim().toLowerCase()));
  const lengths = pages.map((p) => String(p.text ?? "").length).sort((a, b) => a - b);
  const median = lengths[Math.floor(lengths.length / 2)];
  return titles.size / pages.length < 0.5 || median < 300;
}
