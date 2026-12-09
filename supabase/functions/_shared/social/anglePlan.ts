// deno-lint-ignore-file no-explicit-any
// Angle plan: decide a batch of posts' angles TOGETHER, before any caption is written, and learn from the past.
//
// postAngle.ts picks one angle per post, alone, and can only be told "don't repeat these 30 labels". Posts
// planned one at a time still drift into one idea in new words ("transforming X into Y" three times in a row).
// Here one call plans the whole batch so the angles differ by construction, and code then checks them:
//   - against each other and the client's last 60 days of topics (word overlap, and the same sentence frame);
//   - what the client's own results say worked or fell flat (computed in code, never written by the model);
//   - what the client rejected.
// Everything outside planAngles() is pure and unit-tested. planAngles() is best-effort: any failure returns
// fewer angles (or none) and the caller falls back to the per-post editor in postAngle.ts.
import { callAIJson, MODELS } from "../ai/ai.ts";
import { topicOf } from "./topicLedger.ts";

export const PLAN_STAGES = ["awareness", "consideration", "decision"] as const;
export type PlanStage = typeof PLAN_STAGES[number];

export interface PlannedAngle {
  angle: string;
  hook: string;
  pillar?: string;
  service?: string;
  stage?: PlanStage;
}

// ---------- similarity ----------

const STOP = new Set(("a an and are as at be by can do does for from has have how in into is it its of on or our so that the their them then " +
  "there these they this to up us was we what when where which who why will with without your you more most not than too very about over under " +
  "make makes made help helps helping using use used get gets").split(" "));

/** Crude stem: enough that "transforming/transform/transforms" and "assessment/assessments" meet. */
function stem(w: string): string {
  return w.replace(/(ations?|ments?|ings?|ness|ies|ed|es|s)$/, (m) => (m === "ies" ? "y" : "")) || w;
}

export function angleTokens(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).map(stem).filter((w) => w.length > 1);
}

/** Word overlap 0..1 between two angles. */
export function angleSimilarity(a: string, b: string): number {
  const A = new Set(angleTokens(a));
  const B = new Set(angleTokens(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/**
 * The sentence frame of an angle: its first word plus a connector like "into" / "versus", when it has one.
 * "transforming feedback resistance into growth" and "transforming silence into dialogue" share the frame
 * "transform|into" although they share no other word -- that is the repetition word overlap cannot see.
 */
export function angleFrame(angle: string): string {
  const words = angle.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const first = stem(words[0]);
  const conn = words.find((w, i) => i > 0 && ["into", "versus", "vs", "over", "behind", "beyond"].includes(w));
  return conn ? `${first}|${conn}` : first;
}

export const SIMILAR_AT = 0.5;
/** A frame the client has already used this many times in its recent topics is treated as worn out. */
export const FRAME_LIMIT = 2;

export function frameCounts(topics: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of topics) {
    const f = angleFrame(t);
    if (f) m.set(f, (m.get(f) ?? 0) + 1);
  }
  return m;
}

/** Why an angle should not be used given the history and the angles already accepted, or null if it is fine. */
export function rejectAngle(angle: string, history: string[], accepted: string[], frames: Map<string, number>): string | null {
  for (const h of history) if (angleSimilarity(angle, h) >= SIMILAR_AT) return `too close to an earlier topic: "${h}"`;
  for (const a of accepted) if (angleSimilarity(angle, a) >= SIMILAR_AT) return `too close to another angle in this plan: "${a}"`;
  const f = angleFrame(angle);
  if (f && f.includes("|") && (frames.get(f) ?? 0) >= FRAME_LIMIT) return `the "${f.replace("|", " ... ")}" sentence frame is already worn out`;
  if (f && f.includes("|") && accepted.some((a) => angleFrame(a) === f)) return `same sentence frame as another angle in this plan`;
  return null;
}

// ---------- learning from results ----------

export interface MetricRow {
  platform: string;
  views?: number | null;
  reach?: number | null;
  engagements?: number | null;
  metadata?: any;
}

export interface TraitStat { trait: string; value: string; posts: number; lift: number }

/** Traits kept on every post's metadata that results can be grouped by. */
export const LEARNED_TRAITS = ["format", "pillar", "service", "stage", "image_style_id"] as const;
const PRIOR_POSTS = 3;
export const MIN_POSTS = 3;
const GOOD = 1.25;
const WEAK = 0.75;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * How each trait value performed relative to the client's own normal, per platform (LinkedIn views and Facebook
 * reach are not comparable, so a post is scored against the median of its own platform). lift 1.0 = normal. Small
 * samples are pulled toward 1.0 as if they had PRIOR_POSTS extra average posts, so two lucky posts prove nothing.
 */
export function traitPerformance(rows: MetricRow[]): TraitStat[] {
  const scored = rows
    .map((r) => ({ r, seen: (r.views ?? r.reach) as number | null | undefined }))
    .filter((x): x is { r: MetricRow; seen: number } => typeof x.seen === "number" && x.seen >= 0);
  const byPlatform = new Map<string, number[]>();
  for (const { r, seen } of scored) byPlatform.set(r.platform, [...(byPlatform.get(r.platform) ?? []), seen]);
  const med = new Map<string, number>();
  for (const [p, xs] of byPlatform) med.set(p, median(xs));

  const acc = new Map<string, { trait: string; value: string; n: number; sum: number }>();
  for (const { r, seen } of scored) {
    const base = med.get(r.platform) ?? 0;
    if (base <= 0 || (byPlatform.get(r.platform)?.length ?? 0) < 4) continue; // too few posts on the channel to define "normal"
    const rel = seen / base;
    for (const trait of LEARNED_TRAITS) {
      const v = r.metadata?.[trait];
      if (typeof v !== "string" || !v) continue;
      const key = `${trait}\u0000${v}`;
      const e = acc.get(key) ?? { trait, value: v, n: 0, sum: 0 };
      e.n++; e.sum += rel;
      acc.set(key, e);
    }
  }
  return [...acc.values()].map((e) => ({
    trait: e.trait, value: e.value, posts: e.n,
    lift: (e.sum + PRIOR_POSTS) / (e.n + PRIOR_POSTS),
  }));
}

export interface Learnings { worked: TraitStat[]; fellFlat: TraitStat[] }

export function summariseLearnings(stats: TraitStat[]): Learnings {
  const solid = stats.filter((s) => s.posts >= MIN_POSTS);
  return {
    worked: solid.filter((s) => s.lift >= GOOD).sort((a, b) => b.lift - a.lift).slice(0, 4),
    fellFlat: solid.filter((s) => s.lift <= WEAK).sort((a, b) => a.lift - b.lift).slice(0, 4),
  };
}

const TRAIT_LABEL: Record<string, string> = { format: "post shape", pillar: "pillar", service: "service", stage: "funnel stage", image_style_id: "image style" };

/** Prompt lines, written by code from the numbers. Empty when there is nothing solid to say. */
export function learningLines(l: Learnings): string {
  const fmt = (s: TraitStat) => `${TRAIT_LABEL[s.trait] ?? s.trait} "${s.value}" (${s.posts} posts, about ${s.lift.toFixed(1)}x this client's normal reach)`;
  const out: string[] = [];
  if (l.worked.length) out.push(`WHAT HAS WORKED FOR THIS CLIENT (lean towards these): ${l.worked.map(fmt).join("; ")}`);
  if (l.fellFlat.length) out.push(`WHAT HAS FALLEN FLAT (do less of these, or find a sharper take): ${l.fellFlat.map(fmt).join("; ")}`);
  return out.join("\n");
}

/** Past results joined to what each post was about. Best-effort: empty on any failure. */
export async function gatherPerformance(supabase: any, clientId: string, days = 90): Promise<MetricRow[]> {
  try {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const { data: metrics } = await supabase.from("post_metrics")
      .select("calendar_id, platform, views, reach, engagements")
      .eq("client_account_id", clientId).gte("posted_at", since).not("calendar_id", "is", null);
    const ids = [...new Set((metrics ?? []).map((m: any) => m.calendar_id))];
    if (!ids.length) return [];
    const { data: cal } = await supabase.from("content_calendar").select("id, metadata").in("id", ids);
    const meta = new Map((cal ?? []).map((c: any) => [c.id, c.metadata]));
    return (metrics ?? []).map((m: any) => ({ platform: m.platform, views: m.views, reach: m.reach, engagements: m.engagements, metadata: meta.get(m.calendar_id) }));
  } catch (e) {
    console.warn("[angle-plan] performance lookup failed:", e instanceof Error ? e.message : e);
    return [];
  }
}

// ---------- planning ----------

export interface PlanInput {
  clientId: string;
  businessName: string;
  industry: string | null;
  audience: string;
  facts: string;
  services?: string[];
  pillars: { name: string; description: string }[];
  /** One entry per post to plan, in order; the platform shapes the angle (an X post needs a one-line idea). */
  slotPlatforms: string[];
  /** Newest-first topics from the client's last ~60 days, drafts included. */
  history: string[];
  learnings?: string;
  /** Reasons the client or an admin rejected earlier drafts. */
  rejections?: string[];
  channelBrief?: string;
}

/** Only the angles that survive the checks, never more than asked for. Pure. */
export function acceptAngles(raw: unknown, want: number, history: string[], pillarNames: string[], priorAccepted: PlannedAngle[] = []): PlannedAngle[] {
  const list = Array.isArray(raw) ? raw : [];
  const frames = frameCounts(history);
  const out: PlannedAngle[] = [];
  const seenAngles = priorAccepted.map((a) => a.angle);
  for (const item of list) {
    if (out.length >= want) break;
    const angle = typeof item?.angle === "string" ? item.angle.trim().replace(/\s+/g, " ") : "";
    const hook = typeof item?.hook === "string" ? item.hook.trim().replace(/\s+/g, " ").slice(0, 220) : "";
    if (angle.length < 8 || angle.length > 200) continue;
    if (rejectAngle(angle, history, seenAngles, frames)) continue;
    const pillar = pillarNames.find((p) => p.toLowerCase() === String(item?.pillar ?? "").toLowerCase());
    const stage = PLAN_STAGES.find((s) => s === String(item?.stage ?? "").toLowerCase());
    const service = typeof item?.service === "string" && item.service.trim() ? item.service.trim().slice(0, 80) : undefined;
    out.push({ angle, hook, pillar, service, stage });
    seenAngles.push(angle);
  }
  return out;
}

async function askForAngles(input: PlanInput, count: number, avoid: string[]): Promise<unknown> {
  const res = await callAIJson<{ angles?: unknown }>({
    source: "plan-angles",
    promptId: "angle-plan.v1",
    clientId: input.clientId,
    model: MODELS.creative,
    fallbackModels: [MODELS.default, MODELS.fast],
    jsonMode: true,
    maxTokens: Math.min(3500, 120 * count + 300),
    temperature: 0.9,
    system:
      "You are the editor of a social feed planning the next batch of posts TOGETHER, so that no two posts feel alike. " +
      "Each angle starts from a concrete audience problem, question, situation, mistake, opinion or practical tip, never a product description, " +
      "and must be something one of the business's real services can help with. Spread the batch across different services, pillars, " +
      "funnel stages (awareness, consideration, decision) and kinds of idea (a mistake, a myth, a how-to, a question, a comparison, a scenario). " +
      "Vary the sentence structure of the angles: never start two angles with the same word or reuse a frame like 'Transforming X into Y'. " +
      "Every angle must be clearly different from every recent topic. Never invent statistics, client results, product features or integrations; stay inside the facts. " +
      'Return ONLY {"angles":[{"angle":"6-16 words","hook":"one-sentence opening idea that is not a stock phrase","pillar":"exact pillar name","service":"which service it ties to","stage":"awareness|consideration|decision"}]} with exactly the number asked for, in the order of the posts.',
    prompt:
      `Business: ${input.businessName} (${input.industry || "business"})\nAudience: ${input.audience}\n` +
      (input.services?.length ? `Services: ${input.services.slice(0, 8).join("; ")}\n` : "") +
      (input.pillars.length ? `Pillars (use these exact names):\n${input.pillars.map((p) => `- ${p.name}${p.description ? `: ${p.description}` : ""}`).join("\n")}\n` : "") +
      (input.channelBrief ? `Channel brief: ${input.channelBrief}\n` : "") +
      `\nPlan ${count} posts, one angle each, for these platforms in order: ${input.slotPlatforms.slice(0, count).join(", ")}.\n` +
      (input.learnings ? `\n${input.learnings}\n` : "") +
      (input.rejections?.length ? `\nTHE CLIENT REJECTED EARLIER DRAFTS FOR THESE REASONS (do not repeat them):\n${input.rejections.slice(0, 5).map((r) => `- ${r}`).join("\n")}\n` : "") +
      `\nFACTS:\n${input.facts.slice(0, 1800)}\n` +
      `\nRECENT TOPICS (do not revisit or reword any of these): ${avoid.slice(0, 45).join(" | ") || "none yet"}`,
  });
  return res?.angles;
}

/**
 * Plans `slotPlatforms.length` angles in one call, filters them in code, and asks once more for however many
 * were rejected. May return fewer than asked; the caller covers the rest with the per-post editor.
 */
export async function planAngles(input: PlanInput): Promise<PlannedAngle[]> {
  const want = input.slotPlatforms.length;
  if (want === 0) return [];
  const pillarNames = input.pillars.map((p) => p.name);
  let accepted: PlannedAngle[] = [];
  try {
    accepted = acceptAngles(await askForAngles(input, want, input.history), want, input.history, pillarNames);
    if (accepted.length < want) {
      const need = want - accepted.length;
      const retry = await askForAngles(input, need, [...accepted.map((a) => a.angle), ...input.history]);
      accepted = [...accepted, ...acceptAngles(retry, need, input.history, pillarNames, accepted)];
    }
  } catch (e) {
    console.warn("[angle-plan] planning failed, posts fall back to the per-post editor:", e instanceof Error ? e.message : e);
  }
  return accepted;
}

/**
 * Hands out the planned angles to slots: the first unused angle written for the slot's pillar, else the next
 * unused one. Mutates `pool` (removes the angle it returns). Pure.
 */
export function takeAngle(pool: PlannedAngle[], pillar?: string): PlannedAngle | null {
  if (!pool.length) return null;
  const i = pillar ? pool.findIndex((a) => a.pillar === pillar) : -1;
  return pool.splice(i >= 0 ? i : 0, 1)[0];
}

/** History strings for the plan from calendar rows, newest first. */
export function planHistory(rows: Array<{ title?: string | null; metadata?: any }>, limit = 45): string[] {
  const out: string[] = [];
  for (const r of rows) {
    const t = topicOf(r);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}
