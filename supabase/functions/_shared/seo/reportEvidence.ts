// What the Quick Analysis report shows as proof: the problems the scan measured, the AI
// readiness breakdown and the three things to do first. Shared by the web report and the
// emailed PDF. Pure: no network, no Deno APIs.

export interface EvidenceItem {
  title: string;
  detail: string;
  severity: "Critical" | "Needs work";
  /** Pages (of those checked) with this problem; absent for homepage/contact-page signals. */
  pages?: number;
}

export interface Evidence {
  pagesChecked: number;
  /** The site only renders with JavaScript, so parts of it could not be read. */
  limited: boolean;
  items: EvidenceItem[];
}

export interface Priority {
  title: string;
  description: string;
  tag: "Quick Win" | "Medium Term";
}

interface Measurement {
  pages_checked?: number;
  limited?: boolean;
  checks?: { check_id: string; title: string; severity: string; pages: number; plain?: string }[];
  conversion_signals?: { label: string; found: boolean; max: number }[];
}

// check id -> [what to do, impact 1-5, quick to do]
const CHECK_FIXES: Record<string, [string, number, boolean]> = {
  page_error: ["Repair the pages that return an error", 5, false],
  noindex_page: ["Let Google list your pages (remove the noindex tag)", 5, true],
  render_required: ["Make your page text readable without JavaScript", 5, false],
  missing_title: ["Give every page a clear title", 5, true],
  missing_meta_desc: ["Write the summary shown under your Google listing", 4, true],
  missing_h1: ["Add one clear main heading to each page", 4, true],
  missing_viewport: ["Make your pages display properly on phones", 4, true],
  missing_schema: ["Add business details that Google and AI tools can read", 3, false],
  missing_faq_schema: ["Mark up your questions and answers", 3, true],
  missing_canonical: ["Tell Google which address is the real one for each page", 3, true],
  canonical_mismatch: ["Point each page's canonical tag at itself", 3, true],
  thin_content: ["Add useful detail to your thinnest pages", 3, false],
  images_missing_alt: ["Describe your images in words", 3, true],
  mixed_content: ["Load every file over a secure connection", 3, true],
  title_too_short: ["Make short page titles more descriptive", 3, true],
  title_too_long: ["Shorten page titles so Google shows them in full", 2, true],
  meta_desc_length: ["Adjust your Google summaries to the right length", 2, true],
  multiple_h1: ["Keep one main heading per page", 2, true],
  redirect_chain: ["Remove unnecessary redirects", 2, true],
  title_h1_mismatch: ["Match each page title to its heading", 2, true],
  weak_local_schema: ["Add your phone number and address to your business markup", 2, true],
  missing_open_graph: ["Make shared links show a title and image", 2, true],
};

// conversion signal label (see scanScore.ts) -> [problem, what to do, why, impact, quick]
const SIGNAL_FIXES: Record<string, [string, string, string, number, boolean]> = {
  "A contact or lead form": ["No contact form found", "Add a short contact form", "Visitors who won't phone have no easy way to reach you.", 5, true],
  "A tap-to-call phone number": ["No tap-to-call phone number", "Make your phone number tap-to-call", "Most local searches happen on phones, where one tap should start a call.", 4, true],
  "Clear action buttons (book, get a quote, contact)": ["No clear action buttons", "Add a clear button such as Book or Get a quote", "Visitors need an obvious next step.", 5, true],
  "Online booking or scheduling": ["No online booking found", "Let visitors book a time online", "People can commit without waiting for a reply.", 3, false],
  "Trust marks (licensed, guaranteed, years in business)": ["No trust marks found", "Show licences, guarantees or years in business", "Proof near your buttons makes contacting you feel safer.", 2, true],
  "A clear offer or pricing": ["No clear offer or price", "State a concrete offer, such as a free quote", "Visitors should know what the next step costs.", 3, true],
};

const MAX_ITEMS = 8;

/** Every measured problem, biggest first. Empty when the scan predates measurements. */
function problems(m?: Measurement) {
  const fromChecks = (m?.checks ?? []).map((c) => {
    const [action, impact, quick] = CHECK_FIXES[c.check_id] ?? [`Fix: ${c.title}`, 2, false];
    const critical = c.severity === "critical";
    return {
      item: { title: c.title, detail: c.plain ?? "", severity: critical ? "Critical" : "Needs work", pages: c.pages } as EvidenceItem,
      action, quick, rank: impact + (critical ? 10 : 0),
    };
  });
  const fromSignals = (m?.conversion_signals ?? []).filter((s) => !s.found && SIGNAL_FIXES[s.label]).map((s) => {
    const [title, action, why, impact, quick] = SIGNAL_FIXES[s.label];
    return { item: { title, detail: why, severity: "Needs work" } as EvidenceItem, action, quick, rank: impact };
  });
  return [...fromChecks, ...fromSignals].sort((a, b) => b.rank - a.rank);
}

export function buildEvidence(m?: Measurement): Evidence | undefined {
  if (!m?.pages_checked) return;
  return { pagesChecked: m.pages_checked, limited: !!m.limited, items: problems(m).slice(0, MAX_ITEMS).map((p) => p.item) };
}

export function topPriorities(m?: Measurement, count = 3): Priority[] {
  return problems(m).slice(0, count).map((p) => ({
    title: p.action,
    description: p.item.detail || p.item.title,
    tag: p.quick ? "Quick Win" : "Medium Term",
  }));
}

export interface ReadinessRow {
  total_score: number;
  schema_score: number;
  faq_structure_score: number;
  crawlability_score: number;
}
export const READINESS_COLUMNS = "total_score, schema_score, faq_structure_score, crawlability_score";

/** Same pass marks as the client portal's AI search card. */
export const readinessChecks = (r: ReadinessRow) => [
  { label: "AI bots can read your content", ok: r.crawlability_score >= 10 },
  { label: "Business details marked up (schema)", ok: r.schema_score >= 15 },
  { label: "Questions and answers AI can quote", ok: r.faq_structure_score >= 14 },
];
