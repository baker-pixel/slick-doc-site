// Turns Post for Me's per-platform metrics into one comparable-within-a-platform
// shape, and decides which posts are worth asking about. Pure: the network and
// database live in sync-post-metrics.

export interface NormalizedMetrics {
  views: number | null; reach: number | null; likes: number | null; comments: number | null;
  shares: number | null; clicks: number | null; saves: number | null; engagements: number | null;
}

const num = (v: unknown): number | null => {
  const x = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.round(x)) : null;
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const sum = (...xs: (number | null)[]): number | null => {
  const got = xs.filter((x): x is number => x != null);
  return got.length ? got.reduce((a, b) => a + b, 0) : null;
};

/**
 * Field names are Post for Me's own, per platform (see its OpenAPI spec). Where a
 * platform has no such number the field is null, never zero: absent is not nothing.
 */
export function normalizeMetrics(platform: string, metrics: unknown): NormalizedMetrics {
  const m = obj(metrics);
  const empty: NormalizedMetrics = { views: null, reach: null, likes: null, comments: null, shares: null, clicks: null, saves: null, engagements: null };
  let out: NormalizedMetrics;

  switch (platform) {
    case "linkedin":
      out = { ...empty, views: num(m.impressionCount), likes: num(m.likeCount), comments: num(m.commentCount), shares: num(m.shareCount), clicks: num(m.clickCount) };
      break;
    case "twitter": {
      const pub = obj(m.public_metrics), org = obj(m.organic_metrics);
      out = {
        ...empty, views: num(pub.impression_count) ?? num(org.impression_count), likes: num(pub.like_count) ?? num(org.like_count),
        comments: num(pub.reply_count) ?? num(org.reply_count), shares: num(pub.retweet_count) ?? num(org.retweet_count),
        clicks: num(org.url_link_clicks), saves: num(pub.bookmark_count),
      };
      break;
    }
    case "instagram":
      out = { ...empty, views: num(m.views), reach: num(m.reach), likes: num(m.likes), comments: num(m.comments), shares: num(m.shares), saves: num(m.saved) };
      break;
    case "facebook":
      // Facebook gives reach and reactions, but no impressions.
      out = { ...empty, reach: num(m.reach), likes: num(m.reactions_total), comments: num(m.comments), shares: num(m.shares) };
      break;
    default:
      return empty;
  }
  out.engagements = platform === "instagram" && num(m.total_interactions) != null
    ? num(m.total_interactions)
    : sum(out.likes, out.comments, out.shares, out.clicks, out.saves);
  return out;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Metrics take a while to appear on a new post, so do not ask too early. */
export const MIN_POST_AGE_MS = 2 * HOUR;
/** Posts older than this with no numbers yet are still worth one backfill. */
export const MAX_BACKFILL_AGE_MS = 90 * DAY;

/**
 * Fresh posts change fast and settle after about a week. Ask daily at first,
 * then every few days, and stop once a reading was taken a month after posting.
 */
export function needsRefresh(postedAt: string, existingFetchedAt: string | null | undefined, now = Date.now()): boolean {
  const posted = new Date(postedAt).getTime();
  const age = now - posted;
  if (!Number.isFinite(posted) || age < MIN_POST_AGE_MS) return false;
  if (!existingFetchedAt) return age <= MAX_BACKFILL_AGE_MS;
  const fetched = new Date(existingFetchedAt).getTime();
  if (fetched - posted >= 30 * DAY) return false;
  return now - fetched >= (age <= 7 * DAY ? 20 * HOUR : 5 * DAY);
}

export interface PfmResultLite { social_account_id?: string; success?: boolean; platform_data?: { id?: string } | null }

/** A post can have several per-account results; take the successful one, preferring the one that matches the platform id we saved. */
export function pickResult(results: PfmResultLite[], platformPostId?: string | null): PfmResultLite | null {
  const ok = results.filter((r) => r?.success !== false && r?.social_account_id);
  return ok.find((r) => platformPostId && r.platform_data?.id && String(r.platform_data.id) === String(platformPostId)) ?? ok[0] ?? null;
}

export interface FeedPostLite { platform_post_id?: string; metrics?: unknown }

/** The feed is filtered by id server-side; match again here so a loose filter can never attach another post's numbers. */
export function pickFeedPost(items: FeedPostLite[], platformPostId: string): FeedPostLite | null {
  return items.find((i) => i?.platform_post_id != null && String(i.platform_post_id) === String(platformPostId)) ?? null;
}
