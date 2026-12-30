// deno-lint-ignore-file no-explicit-any
// The social strategist: the step that acts on the cycle review. When a cycle closes, the review judges its numbers
// and proposes bets, and the claims layer holds what the client told us; the strategist turns those, plus each
// channel's results, into this cycle's plan for each channel. It adds no bet system and no switch of its own.
//
// Two parts, kept apart on purpose:
//   - the recommended split of posts is arithmetic (channelShares): explainable, tested, no model involved;
//     it is only a recommendation: the strategist never writes a channel split (see socialBrief.ts);
//   - the wording of each channel's role, themes and format is written by a model
//     (writeStrategistBrief) and then checked: it may not state a figure that is not in the evidence.
import { callAIJson, MODELS } from "../../ai/ai.ts";
import { playbook } from "../../playbooks/index.ts";

export const PLATFORM_LABEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", twitter: "X" };

export interface ChannelEvidence {
  platform: string;
  /** Published posts with numbers in the window. */
  posts: number;
  /** Average views per post (impressions; reach where a platform reports no views). Null = no numbers. */
  avgViews: number | null;
  avgEngagements: number | null;
}

export interface PlatformBrief {
  platform: string;
  /** RECOMMENDED share of the cycle's posts, 0 to 1. The real split is the channel plan's, not this. */
  recommended_share: number;
  recommended_posts: number;
  role: string;
  themes: string[];
  format: string;
  /** The numbers this channel's share rests on, written by code, never by the model. */
  evidence: string;
}

export interface SocialBrief {
  version: 1;
  generated_at: string;
  /** False in the review's shadow mode: stored for inspection, not used in captions or the split. */
  live: boolean;
  summary: string;
  platforms: PlatformBrief[];
  /** The social bets the cycle review proposed for this cycle, copied as they are. The strategist writes none of its own. */
  bets: { change: string; evidence: string }[];
  basis: { window_days: number; quota: number; recommended_counts: Record<string, number>; recommended_weights: Record<string, number> };
}

// A channel with few posts says little, so its numbers are pulled toward the average of all channels
// as if it had PRIOR_POSTS extra posts at that average. No channel falls under MIN_SHARE or goes over
// MAX_SHARE of the posts in one cycle: a single month of numbers should move the plan, not flip it.
const PRIOR_POSTS = 6;
const MIN_SHARE = 0.10;
const MAX_SHARE = 0.55;
/** Shares (0..1, sum 1) from each channel's average views, pulled toward the mean and clamped. */
export function channelShares(ev: ChannelEvidence[]): Record<string, number> {
  const n = ev.length;
  if (n === 0) return {};
  if (n === 1) return { [ev[0].platform]: 1 };
  const equal = Object.fromEntries(ev.map((e) => [e.platform, 1 / n]));

  const withData = ev.filter((e) => e.posts > 0 && e.avgViews !== null);
  const totalPosts = withData.reduce((s, e) => s + e.posts, 0);
  if (withData.length < 2 || totalPosts === 0) return equal;
  const mean = withData.reduce((s, e) => s + e.posts * (e.avgViews as number), 0) / totalPosts;
  if (mean <= 0) return equal;

  const raw: Record<string, number> = {};
  for (const e of ev) {
    const posts = e.avgViews === null ? 0 : e.posts;
    const score = e.avgViews ?? mean;
    raw[e.platform] = (posts * score + PRIOR_POSTS * mean) / (posts + PRIOR_POSTS);
  }

  // Clamp to [MIN_SHARE, MAX_SHARE]: fix any channel outside the band, share the rest by weight.
  const fixed: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const free = Object.keys(raw).filter((p) => !(p in fixed));
    const left = 1 - Object.values(fixed).reduce((s, v) => s + v, 0);
    const sum = free.reduce((s, p) => s + raw[p], 0);
    let changed = false;
    for (const p of free) {
      const share = (left * raw[p]) / sum;
      if (share > MAX_SHARE) { fixed[p] = MAX_SHARE; changed = true; }
      else if (share < MIN_SHARE) { fixed[p] = MIN_SHARE; changed = true; }
    }
    if (!changed) break;
  }
  const free = Object.keys(raw).filter((p) => !(p in fixed));
  const left = 1 - Object.values(fixed).reduce((s, v) => s + v, 0);
  const sum = free.reduce((s, p) => s + raw[p], 0);
  const out: Record<string, number> = { ...fixed };
  for (const p of free) out[p] = sum > 0 ? (left * raw[p]) / sum : left / free.length;
  // Every channel can end up clamped in one pass, leaving nothing to absorb the remainder: scale to sum to 1.
  const total = Object.values(out).reduce((a, b) => a + b, 0);
  if (free.length === 0 && total > 0) for (const p of Object.keys(out)) out[p] /= total;
  return out;
}

/** Whole-number weights for allocateCounts (channelPlan.ts), at least 1 each. */
export function channelWeights(ev: ChannelEvidence[]): Record<string, number> {
  const shares = channelShares(ev);
  return Object.fromEntries(Object.entries(shares).map(([p, s]) => [p, Math.max(1, Math.round(s * 100))]));
}

const num = (n: number) => (n >= 100 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));

/** The one-line, code-written evidence for a channel. Every figure here is real. */
export function evidenceLine(e: ChannelEvidence, windowDays: number): string {
  const label = PLATFORM_LABEL[e.platform] ?? e.platform;
  const parts: string[] = [];
  if (e.posts > 0 && e.avgViews !== null) {
    parts.push(`${e.posts} post${e.posts === 1 ? "" : "s"} in ${windowDays} days, about ${num(e.avgViews)} views each`);
  } else if (e.posts > 0) {
    parts.push(`${e.posts} post${e.posts === 1 ? "" : "s"} in ${windowDays} days, no view numbers yet`);
  } else {
    parts.push(`no posts with numbers in ${windowDays} days`);
  }
  return `${label}: ${parts.join(", ")}.`;
}

/**
 * Figures in model-written text that the evidence does not contain. Small whole numbers (1 to 12) are
 * allowed ("two posts a week"); percentages, decimals and anything larger must come from `allowed`.
 */
export function inventedNumbers(text: string, allowed: string): string[] {
  // Whole figures only: "20%" is not covered by "120%", and "159" is not covered by "1590".
  const known = new Set((allowed.match(/\d[\d,.]*%?/g) ?? []).map((n) => n.replace(/[.,]+$/, "").replace(/,/g, "")));
  const out: string[] = [];
  for (const m of text.match(/\d[\d,.]*%?/g) ?? []) {
    const clean = m.replace(/[.,]+$/, "");
    if (/^\d{1,2}$/.test(clean) && Number(clean) <= 12) continue;
    if (!known.has(clean.replace(/,/g, ""))) out.push(clean);
  }
  return out;
}

const clip = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

interface RawBrief { summary?: unknown; platforms?: Record<string, any> }

/** Shapes the model's JSON: known channels only, short strings, no invented figures. Returns the problems found. */
export function shapeBrief(
  raw: RawBrief,
  platforms: string[],
  allowedFigures: string,
): { summary: string; byPlatform: Record<string, { role: string; themes: string[]; format: string }>; problems: string[] } {
  const problems: string[] = [];
  const summary = clip(raw?.summary, 400);
  const byPlatform: Record<string, { role: string; themes: string[]; format: string }> = {};
  for (const p of platforms) {
    const r = raw?.platforms?.[p];
    if (!r) { problems.push(`no entry for ${p}`); continue; }
    const themes = (Array.isArray(r.themes) ? r.themes : []).map((t: unknown) => clip(t, 90)).filter(Boolean).slice(0, 3);
    const entry = { role: clip(r.role, 200), themes, format: clip(r.format, 160) };
    if (!entry.role || themes.length === 0 || !entry.format) { problems.push(`${p} is missing a role, themes or a format`); continue; }
    byPlatform[p] = entry;
  }
  const all = [summary, ...Object.values(byPlatform).flatMap((e) => [e.role, e.format, ...e.themes])].join(" ");
  const bad = inventedNumbers(all, allowedFigures);
  if (bad.length) problems.push(`states figures that are not in the evidence: ${bad.slice(0, 4).join(", ")}`);
  return { summary, byPlatform, problems };
}

export interface BriefInput {
  businessName: string;
  industry?: string | null;
  services: string[];
  audience: string;
  pillars: { name: string; description: string }[];
  evidence: ChannelEvidence[];
  windowDays: number;
  shares: Record<string, number>;
  /** The review's verdicts on last cycle's bets and the bets it proposes for this cycle (social scope). */
  review?: { verdicts?: { bet_id: string; verdict: string; evidence: string }[]; bets?: { change: string; evidence: string; scope: string }[] } | null;
}

/** A plain brief when the model is unavailable or keeps inventing figures. Says only what the numbers say. */
export function fallbackBrief(input: BriefInput): { summary: string; byPlatform: Record<string, { role: string; themes: string[]; format: string }> } {
  const themes = (input.pillars.length ? input.pillars.map((p) => p.name) : input.services).slice(0, 3);
  const ranked = Object.entries(input.shares).sort((a, b) => b[1] - a[1]);
  const lead = ranked[0]?.[0];
  const byPlatform: Record<string, { role: string; themes: string[]; format: string }> = {};
  for (const [p] of ranked) {
    byPlatform[p] = {
      role: p === lead ? "Strongest results so far, so it leads this cycle." : "Kept steady so it can be judged fairly next cycle.",
      themes: themes.length ? themes : ["what the business does for its customers"],
      format: "Short text post with one image.",
    };
  }
  return { summary: "This plan reads each channel's results so far. The numbers are small, so it is a working plan, not a verdict.", byPlatform };
}

export async function writeStrategistBrief(input: BriefInput): Promise<{ summary: string; byPlatform: Record<string, { role: string; themes: string[]; format: string }>; usedFallback: boolean }> {
  const platforms = input.evidence.map((e) => e.platform);
  const evidenceText = input.evidence.map((e) => evidenceLine(e, input.windowDays)).join("\n");
  const shareText = Object.entries(input.shares).map(([p, s]) => `${PLATFORM_LABEL[p] ?? p}: ${Math.round(s * 100)}% of posts`).join("; ");
  const allowed = `${evidenceText} ${shareText} ${JSON.stringify(input.review ?? {})}`;
  const system = `${playbook("social-strategist")}\nReturn JSON: {"summary": string, "platforms": {${platforms.map((p) => `"${p}": {"role": string, "themes": [string], "format": string}`).join(", ")}}}.`;
  const user = [
    `Business: ${input.businessName}${input.industry ? ` (${input.industry})` : ""}`,
    input.services.length ? `Services: ${input.services.join(", ")}` : "",
    input.audience ? `Audience: ${input.audience.slice(0, 300)}` : "",
    input.pillars.length ? `Content pillars (use these, do not invent new ones):\n${input.pillars.map((p) => `- ${p.name}: ${p.description}`).join("\n")}` : "",
    `Results by channel:\n${evidenceText}`,
    `Recommended split of posts (context only: the real split is set elsewhere, so never say how many posts a channel gets): ${shareText}`,
    input.review?.verdicts?.length ? `Verdicts on last cycle's bets:\n${input.review.verdicts.map((v) => `- ${v.verdict}: ${v.evidence}`).join("\n")}` : "",
    input.review?.bets?.length ? `Bets the review proposes for this cycle:\n${input.review.bets.filter((b) => b.scope === "social").map((b) => `- ${b.change} (${b.evidence})`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");

  let note = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await callAIJson<RawBrief>({
        model: MODELS.creative,
        source: "social-strategist",
        maxTokens: 1100,
        messages: [{ role: "system", content: system }, { role: "user", content: note ? `${user}\n\nYour last answer was rejected: ${note}. Fix that.` : user }],
      });
      const shaped = shapeBrief(raw, platforms, allowed);
      if (!shaped.problems.length) return { summary: shaped.summary, byPlatform: shaped.byPlatform, usedFallback: false };
      note = shaped.problems.join("; ");
      console.warn(`[strategist] brief rejected (attempt ${attempt + 1}): ${note}`);
    } catch (e) {
      console.warn("[strategist] brief call failed:", e instanceof Error ? e.message : e);
      note = "the answer was not valid JSON";
    }
  }
  const fb = fallbackBrief(input);
  return { ...fb, usedFallback: true };
}
