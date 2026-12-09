// Phase B — the single source of truth for what each plan tier gets.
//
// Tier used to only shape the onboarding workflow; ongoing engine behavior
// (crawl depth, content volume, prospecting, report cadence) was hardcoded in
// each function. Every engine and cron now reads this module instead, so a
// client's plan actually governs the work they receive, and changing a tier
// changes everything downstream from one place.

export type Tier = "foundation" | "growth" | "transformation";

export interface TierPolicy {
  tier: Tier;
  seo: {
    /** pages crawled per audit */
    crawlPages: number;
    /** most pages the background site crawler reads per crawl (the full-site crawl, not the audit sample) */
    crawlMaxPages: number;
    /** how often a re-audit should run (consumed by the re-audit cron, Phase E) */
    reauditCadenceDays: number;
    /** how far the WordPress apply path may go */
    applyMode: "off" | "key_pages" | "full";
  };
  social: {
    /** content types generated per batch (run-ai-batch) */
    contentTypes: string[];
    /** target published posts per month (content scheduling) */
    postsPerMonth: number;
    composer: { textPerMonth: number; imagesPerMonth: number };
  };
  prospect: {
    enabled: boolean;
    /** prospects discovered per run */
    discoveryBatch: number;
    /** may upload their own contact list (CSV) as a campaign */
    listUpload: boolean;
    /** max contacts accepted per uploaded list */
    maxListSize: number;
    /** outreach emails sent per rolling 24h from the client's own mailbox.
     * A personal/workspace SMTP mailbox that cold-sends in bulk gets throttled
     * or blocked, so this is the deliverability guard, not a billing limit. */
    dailySendCap: number;
  };
  /** Paid-tier live LLM probe -- does ChatGPT/Claude actually cite this client
   * when asked a category+location question. Distinct from the free
   * ai_readiness_scores heuristic (schema/llms.txt/crawlability), which every
   * report gets regardless of tier. */
  aiVisibility: {
    enabled: boolean;
    /** prompts probed per client per monthly run, across both models */
    promptsPerMonth: number;
  };
  reporting: {
    weekly: boolean;
    monthly: boolean;
  };
}

const POLICIES: Record<Tier, TierPolicy> = {
  foundation: {
    tier: "foundation",
    seo: { crawlPages: 5, crawlMaxPages: 100, reauditCadenceDays: 90, applyMode: "off" },
    social: { contentTypes: ["social_post"], postsPerMonth: 4, composer: { textPerMonth: 20, imagesPerMonth: 8 } },
    prospect: { enabled: false, discoveryBatch: 0, listUpload: false, maxListSize: 0, dailySendCap: 0 },
    aiVisibility: { enabled: false, promptsPerMonth: 0 },
    reporting: { weekly: false, monthly: true },
  },
  growth: {
    tier: "growth",
    seo: { crawlPages: 10, crawlMaxPages: 300, reauditCadenceDays: 30, applyMode: "key_pages" },
    social: { contentTypes: ["google_post", "social_post", "email_newsletter"], postsPerMonth: 12, composer: { textPerMonth: 60, imagesPerMonth: 30 } },
    prospect: { enabled: true, discoveryBatch: 10, listUpload: false, maxListSize: 0, dailySendCap: 40 },
    aiVisibility: { enabled: true, promptsPerMonth: 8 },
    reporting: { weekly: true, monthly: true },
  },
  transformation: {
    tier: "transformation",
    seo: { crawlPages: 15, crawlMaxPages: 1000, reauditCadenceDays: 30, applyMode: "full" },
    social: { contentTypes: ["google_post", "social_post", "email_newsletter"], postsPerMonth: 20, composer: { textPerMonth: 150, imagesPerMonth: 75 } },
    prospect: { enabled: true, discoveryBatch: 20, listUpload: true, maxListSize: 5000, dailySendCap: 80 },
    aiVisibility: { enabled: true, promptsPerMonth: 8 },
    reporting: { weekly: true, monthly: true },
  },
};

/** Normalize any stored tier string; unknown/empty falls back to foundation. */
export function tierPolicy(tier: string | null | undefined): TierPolicy {
  const key = (tier ?? "").toLowerCase().trim();
  return POLICIES[key as Tier] ?? POLICIES.foundation;
}
