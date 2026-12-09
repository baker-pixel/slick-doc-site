import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { needsRefresh, normalizeMetrics, pickFeedPost, pickResult } from "./pfmMetrics.ts";

Deno.test("LinkedIn: impressions become views; there is no reach", () => {
  assertEquals(normalizeMetrics("linkedin", { impressionCount: 1200, likeCount: 30, commentCount: 4, shareCount: 2, clickCount: 25, engagement: 0.05 }),
    { views: 1200, reach: null, likes: 30, comments: 4, shares: 2, clicks: 25, saves: null, engagements: 61 });
});

Deno.test("X: public metrics give views, likes, replies and retweets; organic adds link clicks", () => {
  const out = normalizeMetrics("twitter", {
    public_metrics: { impression_count: 800, like_count: 10, reply_count: 1, retweet_count: 3, bookmark_count: 2 },
    organic_metrics: { url_link_clicks: 5 },
  });
  assertEquals([out.views, out.likes, out.comments, out.shares, out.clicks, out.saves, out.engagements], [800, 10, 1, 3, 5, 2, 21]);
});

Deno.test("Instagram: views and reach both exist; total_interactions wins over the sum", () => {
  const out = normalizeMetrics("instagram", { views: 500, reach: 320, likes: 20, comments: 3, shares: 1, saved: 4, total_interactions: 30 });
  assertEquals([out.views, out.reach, out.saves, out.engagements], [500, 320, 4, 30]);
});

Deno.test("Facebook: reach and reactions only. Views stay null because Facebook reports no impressions", () => {
  const out = normalizeMetrics("facebook", { reach: 410, media_views: 99, reactions_total: 12, comments: 2, shares: 1 });
  assertEquals([out.views, out.reach, out.likes, out.comments, out.shares, out.engagements], [null, 410, 12, 2, 1, 15]);
});

Deno.test("absent is null, never zero; junk and unknown platforms do not throw", () => {
  assertEquals(normalizeMetrics("linkedin", {}).engagements, null);
  assertEquals(normalizeMetrics("linkedin", { impressionCount: 0 }).views, 0);
  assertEquals(normalizeMetrics("linkedin", { impressionCount: "abc", likeCount: -5 }).likes, 0);
  assertEquals(normalizeMetrics("linkedin", { impressionCount: "abc" }).views, null);
  assertEquals(normalizeMetrics("tiktok", { views: 5 }).views, null);
  assertEquals(normalizeMetrics("facebook", null).reach, null);
  assertEquals(normalizeMetrics("facebook", [1, 2]).reach, null);
});

const NOW = new Date("2026-11-02T12:00:00Z").getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const H = 3_600_000, D = 24 * H;

Deno.test("needsRefresh: too new waits; new posts refresh daily; older ones every few days; a month-old reading is final", () => {
  assertEquals(needsRefresh(ago(1 * H), null, NOW), false);       // too new
  assertEquals(needsRefresh(ago(3 * H), null, NOW), true);        // first reading
  assertEquals(needsRefresh(ago(3 * D), ago(10 * H), NOW), false); // read recently
  assertEquals(needsRefresh(ago(3 * D), ago(21 * H), NOW), true);  // a day stale
  assertEquals(needsRefresh(ago(20 * D), ago(2 * D), NOW), false);
  assertEquals(needsRefresh(ago(20 * D), ago(6 * D), NOW), true);
  assertEquals(needsRefresh(ago(60 * D), ago(40 * D), NOW), true);  // last read at day 20: not yet a month after posting
  assertEquals(needsRefresh(ago(60 * D), ago(25 * D), NOW), false); // last read at day 35: final

  assertEquals(needsRefresh(ago(120 * D), null, NOW), false);      // too old to backfill
  assertEquals(needsRefresh("not a date", null, NOW), false);
});

Deno.test("pickResult: successful result only, preferring the one matching our saved platform id", () => {
  const rs = [{ social_account_id: "a1", success: false }, { social_account_id: "a2", success: true, platform_data: { id: "p-other" } }, { social_account_id: "a3", success: true, platform_data: { id: "p-mine" } }];
  assertEquals(pickResult(rs, "p-mine")!.social_account_id, "a3");
  assertEquals(pickResult(rs, null)!.social_account_id, "a2");
  assertEquals(pickResult([{ success: false, social_account_id: "x" }], null), null);
  assertEquals(pickResult([], "p"), null);
});

Deno.test("pickFeedPost only returns the exact post, never a neighbour", () => {
  const items = [{ platform_post_id: "111", metrics: { a: 1 } }, { platform_post_id: "222", metrics: { a: 2 } }];
  assertEquals(pickFeedPost(items, "222")!.metrics, { a: 2 });
  assertEquals(pickFeedPost(items, "333"), null);
  assertEquals(pickFeedPost([{ metrics: {} }], "333"), null);
});
