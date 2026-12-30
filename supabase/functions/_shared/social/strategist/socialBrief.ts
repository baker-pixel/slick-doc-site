// deno-lint-ignore-file no-explicit-any
// The strategist's step in the cycle loop. After a cycle closes, the cycle review judges it and proposes bets
// (_shared/client/cycleReview.ts); this reads that review, what the client told us (claims) and each channel's
// results, and writes ONE thing: the brief for the new cycle (client_cycles.social_brief): each channel's role,
// themes and format, plus a recommended split of posts.
//
// It writes nothing else, and it does not re-apply what the caption step already injects (the client's rules and
// preferences): it reads only the review and the channel results. The split of posts between channels belongs to the channel plan (client_channel_plan,
// saved by save-channel-plan, snapshotted per cycle by the scheduler); the strategist only recommends, and an admin
// applies a recommendation through save-channel-plan. It has no switch of its own: it follows the review's setting
// (admin_settings cycle_review, per client):
//   off     nothing is built
//   shadow  the brief is built and stored for inspection; captions ignore it
//   live    captions get each channel's line
import { tierPolicy } from "../../billing/tierPolicy.ts";
import { allocateCounts, windowQuota } from "./channelPlan.ts";
import { reviewMode } from "../../client/cycleReview.ts";
import { getSocialPillarDetails } from "./socialStrategy.ts";
import { channelShares, channelWeights, evidenceLine, writeStrategistBrief, type ChannelEvidence, type SocialBrief } from "./strategist.ts";

const WINDOW_DAYS = 56;
const DAY_MS = 24 * 60 * 60 * 1000;
const KNOWN = ["facebook", "instagram", "linkedin", "twitter"];

export interface BuildResult {
  brief: SocialBrief;
  cycleId: string | null;
}

/** Channel results from post_metrics for the last WINDOW_DAYS: the same table the cycle review's numbers come from. */
export async function gatherEvidence(supabase: any, clientId: string, platforms: string[]): Promise<ChannelEvidence[]> {
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS).toISOString();
  const { data: rows } = await supabase.from("post_metrics")
    .select("platform, views, reach, engagements")
    .eq("client_account_id", clientId).gte("posted_at", since);
  return platforms.map((platform) => {
    const mine = (rows ?? []).filter((r: any) => r.platform === platform);
    // Views where a platform reports them, reach otherwise (Facebook has no views).
    const seen = mine.map((r: any) => (r.views ?? r.reach)).filter((v: unknown): v is number => typeof v === "number");
    const eng = mine.map((r: any) => r.engagements).filter((v: unknown): v is number => typeof v === "number");
    const avg = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null);
    return { platform, posts: seen.length, avgViews: avg(seen), avgEngagements: avg(eng) };
  });
}

/**
 * Builds the brief for the client's current cycle. `apply` saves it; without it the brief is only returned,
 * whatever the review setting is. A cycle's brief is built once: a second `apply` is refused unless `rebuild`
 * is set, so a resumed cycle never changes what it already promised. Returns an error string when there is
 * nothing to plan, the review is off and `apply` was asked for, or the cycle already has its brief.
 */
export async function buildSocialBrief(
  supabase: any,
  clientId: string,
  opts: { apply: boolean; rebuild?: boolean },
): Promise<BuildResult | { error: string }> {
  const mode = await reviewMode(supabase, clientId);
  if (opts.apply && mode === "off") return { error: "cycle review is off for this client, so the strategist is off too" };

  const { data: client } = await supabase.from("client_accounts")
    .select("id, business_name, industry, tier, context_profile").eq("id", clientId).maybeSingle();
  if (!client) return { error: "client not found" };

  const { data: cycle } = await supabase.from("client_cycles")
    .select("id, period_start, period_end, plan, social_brief")
    .eq("client_account_id", clientId).in("status", ["planning", "active"])
    .order("period_end", { ascending: false }).limit(1).maybeSingle();

  if (opts.apply && cycle?.social_brief && !opts.rebuild) return { error: "this cycle already has its brief (pass rebuild to replace it)" };

  // Only channels the client chose and has connected: the scheduler skips the rest and never redistributes.
  const { data: planRows } = await supabase.from("client_channel_plan")
    .select("platform").eq("client_account_id", clientId).eq("active", true);
  const { data: connectedRows } = await supabase.from("client_postforme_accounts")
    .select("platform").eq("client_id", clientId).eq("status", "connected");
  const connected = new Set((connectedRows ?? []).map((r: any) => r.platform));
  const chosen = (planRows ?? []).filter((r: any) => KNOWN.includes(r.platform) && connected.has(r.platform));
  const platforms = chosen.map((r: any) => r.platform as string);
  if (platforms.length === 0) return { error: "no active, connected channels to plan" };

  const evidence = await gatherEvidence(supabase, clientId, platforms);
  const shares = channelShares(evidence);
  const weights = channelWeights(evidence);
  const start = cycle ? new Date(cycle.period_start) : new Date();
  const end = cycle ? new Date(cycle.period_end) : new Date(start.getTime() + 28 * DAY_MS);
  const quota = windowQuota(tierPolicy(client.tier).social.postsPerMonth, start, end);
  const counts = allocateCounts(weights, quota);

  const review = cycle?.plan?.review ?? null;
  const ctx = (client.context_profile ?? {}) as Record<string, unknown>;
  const pillars = await getSocialPillarDetails(supabase, clientId).catch(() => []);

  const written = await writeStrategistBrief({
    businessName: client.business_name,
    industry: client.industry,
    services: Array.isArray(ctx.services) ? (ctx.services as string[]).slice(0, 8) : [],
    audience: typeof ctx.target_audience === "string" ? ctx.target_audience : "",
    pillars, evidence, windowDays: WINDOW_DAYS, shares, review,
  });

  const socialBets = (Array.isArray(review?.bets) ? review.bets : [])
    .filter((b: any) => b?.scope === "social")
    .map((b: any) => ({ change: String(b.change), evidence: String(b.evidence) }));
  const brief: SocialBrief = {
    version: 1,
    generated_at: new Date().toISOString(),
    live: mode === "live",
    summary: written.summary,
    platforms: evidence.map((e) => ({
      platform: e.platform,
      recommended_share: shares[e.platform] ?? 0,
      recommended_posts: counts[e.platform] ?? 0,
      ...(written.byPlatform[e.platform] ?? { role: "", themes: [], format: "" }),
      evidence: evidenceLine(e, WINDOW_DAYS),
    })),
    bets: socialBets,
    basis: { window_days: WINDOW_DAYS, quota, recommended_counts: counts, recommended_weights: weights },
  };

  if (!opts.apply) return { brief, cycleId: cycle?.id ?? null };
  if (!cycle) return { error: "no active cycle to attach the brief to" };
  // Written once: unless this is an explicit rebuild, only an empty slot is filled, so two runs that both passed the
  // check above cannot overwrite each other. Zero rows written is reported, never counted as success (it also
  // happens when the column does not exist yet and the update fails).
  let q = supabase.from("client_cycles").update({ social_brief: brief }).eq("id", cycle.id);
  if (!opts.rebuild) q = q.is("social_brief", null);
  const { data: written2, error: writeErr } = await q.select("id");
  if (writeErr) return { error: `could not save the brief: ${writeErr.message}` };
  if (!written2?.length) return { error: "this cycle already has its brief (written by another run)" };
  return { brief, cycleId: cycle.id };
}

/**
 * One line for a post's prompt: what this channel is for this cycle. Empty unless the brief is live and covers the
 * channel. Themes are kept only while they are still current pillars (pillars can be regenerated mid-cycle by the
 * context refresh), and the review's bets are not repeated here: in live mode they already shaped the pillars
 * through `learned`.
 */
export function channelBriefLine(brief: SocialBrief | null | undefined, platform: string, currentPillars?: string[]): string {
  if (!brief?.live) return "";
  const p = brief.platforms?.find((x) => x.platform === platform);
  if (!p || !p.role) return "";
  const have = currentPillars?.map((n) => n.toLowerCase());
  const themes = have ? p.themes.filter((t) => have.some((n) => n.includes(t.toLowerCase()) || t.toLowerCase().includes(n))) : p.themes;
  return `${p.role}${themes.length ? ` Themes this cycle: ${themes.join("; ")}.` : ""} Format: ${p.format}`;
}
