// deno-lint-ignore-file no-explicit-any
// What a client's own results say worked or fell flat. Computed in code, never written by the model.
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
