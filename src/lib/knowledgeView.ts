// What we hold about a client, in one read-only list for the portal's "What we know about you". Pure (no
// imports) so it is unit tested from supabase/functions/_shared/portal/knowledgeView.test.ts.
// Nothing here is stored: it reads the places clients already edit (Company Context, brand kit) plus the
// rules and facts held as claims, and says where each line came from.

export interface KnowledgeItem { text: string; source: string; quote?: string; url?: string }
export interface KnowledgeSection { id: "business" | "voice" | "instructions"; title: string; items: KnowledgeItem[] }

export interface ProfileInput {
  industry?: string | null;
  website_summary?: string | null;
  context_profile?: {
    business_summary?: string; target_audience?: string; location?: string; tone?: string;
    services?: string[]; differentiators?: string[]; verified_facts?: string[]; never_say?: string[];
    website_suggestions?: Record<string, unknown[] | undefined>;
  } | null;
}
export interface ClaimInput { kind: string; value: string; source_type: string; quote?: string | null; source_ref?: string | null; status: string }

const clean = (s: unknown): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(clean).filter(Boolean) : []);

/** `never_say` holds both words to avoid ("cheap") and whole instructions ("Always shorten posts"). An instruction is kept
 * as written only when it plainly is one (Always / Never / Don't / Avoid / Stop); everything else is what the field means, a
 * phrase to avoid, and gets the "Never say:" prefix. Verbs like "Use" or "Make" are ambiguous ("Use for hiring decisions"
 * is a phrase to avoid), so they are NOT treated as instructions. */
const IMPERATIVE = /^(always|never|do not|don't|dont|avoid|stop)\b/i;
export const ruleText = (entry: string): string => (IMPERATIVE.test(entry.trim()) ? entry.trim() : `Never say: ${entry.trim()}`);

const TONE: Record<string, string> = { professional: "Professional", friendly: "Friendly", casual: "Casual", expert: "Expert and authoritative" };

const CLAIM_SOURCE: Record<string, string> = {
  owner: "You told us", client_feedback: "From your feedback", website: "From your website", cycle_review: "Noted by us", metric: "Noted by us", agent: "Noted by us",
};

export function buildKnowledge(account: ProfileInput, claims: ClaimInput[]): KnowledgeSection[] {
  const cp = account.context_profile ?? {};
  const biz: KnowledgeItem[] = [];
  const add = (into: KnowledgeItem[], text: string, source: string, extra: Partial<KnowledgeItem> = {}) => { if (text) into.push({ text, source, ...extra }); };

  add(biz, clean(cp.business_summary) || clean(account.website_summary), "Company Context");
  add(biz, clean(account.industry) && `Industry: ${clean(account.industry)}`, "Company Context");
  add(biz, clean(cp.target_audience) && `Who you serve: ${clean(cp.target_audience)}`, "Company Context");
  add(biz, clean(cp.location) && `Places: ${clean(cp.location)}`, "Company Context");
  for (const s of list(cp.services)) add(biz, `Service: ${s}`, "Company Context");
  for (const d of list(cp.differentiators)) add(biz, `Sets you apart: ${d}`, "Company Context");
  for (const c of claims) {
    if (c.kind === "fact" && (c.status === "active" || c.status === "proposed")) {
      add(biz, clean(c.value), CLAIM_SOURCE[c.source_type] ?? "Noted by us", { quote: clean(c.quote) || undefined, url: c.source_type === "website" ? clean(c.source_ref) || undefined : undefined });
    }
  }

  const voice: KnowledgeItem[] = [];
  add(voice, cp.tone ? `Tone: ${TONE[cp.tone] ?? clean(cp.tone)}` : "", "Company Context");
  for (const n of list(cp.never_say)) add(voice, ruleText(n), "Company Context");
  // A fact that is also held as a claim is shown once, in "About your business", with its quote and page.
  const claimedFacts = new Set(claims.filter((c) => c.kind === "fact" && (c.status === "active" || c.status === "proposed")).map((c) => clean(c.value).toLowerCase()));
  for (const f of list(cp.verified_facts)) if (!claimedFacts.has(f.toLowerCase())) add(voice, `May state as fact: ${f}`, "Company Context");

  const instructions: KnowledgeItem[] = [];
  const shown = new Set(voice.map((v) => v.text.toLowerCase()));
  for (const c of claims) {
    // "Never say: x" is mirrored from Company Context into a rule claim; it is already listed above.
    if ((c.kind === "rule" || c.kind === "preference") && c.status === "active" && !shown.has(clean(c.value).toLowerCase())) {
      add(instructions, clean(c.value), CLAIM_SOURCE[c.source_type] ?? "Noted by us");
    }
  }

  return ([
    { id: "business", title: "About your business", items: biz },
    { id: "voice", title: "How we write for you", items: voice },
    { id: "instructions", title: "Standing instructions", items: instructions },
  ] as KnowledgeSection[]).filter((s) => s.items.length > 0);
}

/** Findings from the website that are waiting for the client to accept or dismiss. */
export function pendingSuggestions(account: ProfileInput): number {
  const s = account.context_profile?.website_suggestions ?? {};
  return Object.values(s).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);
}
