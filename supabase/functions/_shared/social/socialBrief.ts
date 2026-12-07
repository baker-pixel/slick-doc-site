// deno-lint-ignore-file no-explicit-any
// Builds and applies the social brief for a client's current cycle: reads the channel results and audience
// size, asks the strategist for each channel's plan, saves it on the cycle and (only for clients switched on
// with context_profile.strategist = true) sets the cycle's channel split from it.
import { tierPolicy } from "../billing/tierPolicy.ts";
import { allocateCounts, windowQuota } from "./channelPlan.ts";
import { usableClaims } from "../client/claims.ts";
import { claimLines } from "../client/cycleClaims.ts";
import { getSocialPillarDetails } from "./socialStrategy.ts";
import {
  audienceMode, channelShares, channelWeights, evidenceLine, writeStrategistBrief,
  type ChannelEvidence, type SocialBrief,
} from "./strategist.ts";

const WINDOW_DAYS = 56;
const DAY_MS = 24 * 60 * 60 * 1000;
const KNOWN = ["facebook", "instagram", "linkedin", "twitter"];

export interface BuildResult {
  brief: SocialBrief;
  /** snapshot = channel split written to the cycle; already_set = the scheduler had already fixed it; off = client not switched on. */
  applied: "snapshot" | "already_set" | "off" | "dry_run";
  cycleId: string | null;
}

/** Channel results from post_metrics (last WINDOW_DAYS) and the latest typed-in follower counts. */
export async function gatherEvidence(supabase: any, clientId: string, platforms: string[]): Promise<ChannelEvidence[]> {
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS).toISOString();
  const { data: rows } = await supabase.from("post_metrics")
    .select("platform, views, reach, engagements, posted_at")
    .eq("client_account_id", clientId).gte("posted_at", since);
  const { data: stats } = await supabase.from("client_audience_stats")
    .select("platform, followers, recorded_at").eq("client_account_id", clientId).order("recorded_at", { ascending: false });
  const followers: Record<string, number> = {};
  for (const s of stats ?? []) if (!(s.platform in followers)) followers[s.platform] = s.followers;

  return platforms.map((platform) => {
    const mine = (rows ?? []).filter((r: any) => r.platform === platform);
    // Views where a platform reports them, reach otherwise (Facebook has no views).
    const seen = mine.map((r: any) => (r.views ?? r.reach)).filter((v: unknown): v is number => typeof v === "number");
    const eng = mine.map((r: any) => r.engagements).filter((v: unknown): v is number => typeof v === "number");
    const avg = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null);
    return { platform, posts: seen.length, avgViews: avg(seen), avgEngagements: avg(eng), followers: followers[platform] ?? null };
  });
}

export async function buildSocialBrief(
  supabase: any,
  clientId: string,
  opts: {
    /** Write the brief to the cycle (and the split, for switched-on clients). False = just return it. */
    apply: boolean;
    /** From the cycle rollover when called there; otherwise read from the client's claims. */
    learned?: string[];
    review?: { verdicts?: any[]; bets?: any[] } | null;
  },
): Promise<BuildResult | { error: string }> {
  const { data: client } = await supabase.from("client_accounts")
    .select("id, business_name, industry, tier, context_profile").eq("id", clientId).maybeSingle();
  if (!client) return { error: "client not found" };

  const { data: cycle } = await supabase.from("client_cycles")
    .select("id, period_start, period_end, channel_plan, plan")
    .eq("client_account_id", clientId).in("status", ["planning", "active"])
    .order("period_end", { ascending: false }).limit(1).maybeSingle();

  // Only channels the client chose and has connected: the scheduler skips the rest and never redistributes.
  const { data: planRows } = await supabase.from("client_channel_plan")
    .select("platform").eq("client_account_id", clientId).eq("active", true);
  const { data: connectedRows } = await supabase.from("client_postforme_accounts")
    .select("platform").eq("client_id", clientId).eq("status", "connected");
  const connected = new Set((connectedRows ?? []).map((r: any) => r.platform));
  const platforms = (planRows ?? []).map((r: any) => r.platform).filter((p: string) => KNOWN.includes(p) && connected.has(p));
  if (platforms.length === 0) return { error: "no active, connected channels to plan" };

  const evidence = await gatherEvidence(supabase, clientId, platforms);
  const shares = channelShares(evidence);
  const weights = channelWeights(evidence);

  const start = cycle ? new Date(cycle.period_start) : new Date();
  const end = cycle ? new Date(cycle.period_end) : new Date(start.getTime() + 28 * DAY_MS);
  const quota = windowQuota(tierPolicy(client.tier).social.postsPerMonth, start, end);
  const counts = allocateCounts(weights, quota);

  let learned = opts.learned;
  if (!learned) {
    try { learned = claimLines(await usableClaims(supabase, clientId, ["rule", "preference", "learning"]), []); } catch { learned = []; }
  }
  const review = opts.review ?? cycle?.plan?.review ?? null;
  const ctx = (client.context_profile ?? {}) as Record<string, unknown>;
  const pillars = await getSocialPillarDetails(supabase, clientId).catch(() => []);

  const written = await writeStrategistBrief({
    businessName: client.business_name,
    industry: client.industry,
    services: Array.isArray(ctx.services) ? (ctx.services as string[]).slice(0, 8) : [],
    audience: typeof ctx.target_audience === "string" ? ctx.target_audience : "",
    pillars,
    evidence, windowDays: WINDOW_DAYS, mode: audienceMode(evidence), shares, learned: learned ?? [], review,
  });

  const brief: SocialBrief = {
    version: 1,
    generated_at: new Date().toISOString(),
    mode: audienceMode(evidence),
    summary: written.summary,
    platforms: evidence.map((e) => ({
      platform: e.platform,
      share: shares[e.platform] ?? 0,
      posts: counts[e.platform] ?? 0,
      ...(written.byPlatform[e.platform] ?? { role: "", themes: [], format: "", test: "" }),
      evidence: evidenceLine(e, WINDOW_DAYS),
    })),
    basis: { window_days: WINDOW_DAYS, quota, counts, weights, followers: Object.fromEntries(evidence.map((e) => [e.platform, e.followers])) },
  };

  if (!opts.apply || !cycle) return { brief, applied: "dry_run", cycleId: cycle?.id ?? null };

  await supabase.from("client_cycles").update({ social_brief: brief }).eq("id", cycle.id);

  if (ctx.strategist !== true) return { brief, applied: "off", cycleId: cycle.id };
  if (cycle.channel_plan) return { brief, applied: "already_set", cycleId: cycle.id };
  // Same shape the scheduler writes (auto-schedule-content planRowsForClient), only when nothing is fixed yet.
  const { error } = await supabase.from("client_cycles")
    .update({ channel_plan: { quota, counts, weights, snapshotted_at: new Date().toISOString(), source: "strategist" } })
    .eq("id", cycle.id).is("channel_plan", null);
  if (error) return { error: `could not set the channel split: ${error.message}` };
  return { brief, applied: "snapshot", cycleId: cycle.id };
}

/** One line for a post's prompt: what this channel is for this cycle. Empty when there is no brief for the channel. */
export function channelBriefLine(brief: SocialBrief | null | undefined, platform: string): string {
  const p = brief?.platforms?.find((x) => x.platform === platform);
  if (!p || !p.role) return "";
  return `${p.role} Themes this cycle: ${p.themes.join("; ")}. Format: ${p.format}${p.test ? ` Try this cycle: ${p.test}` : ""}`;
}
