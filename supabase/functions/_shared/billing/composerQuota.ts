// Monthly allowance for the client portal's AI Post Composer, from the plan
// (tierPolicy().social.composer). Text and images are counted separately.
// Period = the client's own 30-day billing period, the same anchor that
// social.postsPerMonth progress uses.
//
// Race safety: a use is RESERVED (row inserted) before the AI call, then counted;
// over the limit the reservation is deleted. Two concurrent requests therefore
// cannot both pass on a stale count. A failed generation releases its reservation.
import { tierPolicy } from "./tierPolicy.ts";
import { billingPeriodStart } from "./billingPeriod.ts";

export type ComposerKind = "text" | "image";

const PERIOD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ComposerQuota {
  kind: ComposerKind;
  used: number;
  limit: number;
  remaining: number;
  /** ISO time the allowance resets. */
  resetsAt: string;
}

export function composerLimit(tier: string | null | undefined, kind: ComposerKind): number {
  const c = tierPolicy(tier).social.composer;
  return kind === "text" ? c.textPerMonth : c.imagesPerMonth;
}

export function composerPeriod(anchor: string | Date, now: Date = new Date()): { start: Date; resetsAt: Date } {
  const start = billingPeriodStart(anchor, now, PERIOD_DAYS);
  return { start, resetsAt: new Date(start.getTime() + PERIOD_DAYS * DAY_MS) };
}

export function quotaOf(kind: ComposerKind, tier: string | null | undefined, used: number, resetsAt: Date): ComposerQuota {
  const limit = composerLimit(tier, kind);
  return { kind, used, limit, remaining: Math.max(0, limit - used), resetsAt: resetsAt.toISOString() };
}

export function quotaMessage(q: ComposerQuota): string {
  const what = q.kind === "text" ? (q.limit === 1 ? "AI post" : "AI posts") : (q.limit === 1 ? "AI image" : "AI images");
  const when = new Date(q.resetsAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `You've used ${q.limit === 1 ? "the" : "all"} ${q.limit} ${what} included in your plan this month. It resets on ${when}. You can still write and schedule posts by hand.`;
}

export interface ClientForQuota { id: string; tier?: string | null; onboarded_at?: string | null; created_at?: string | null }

// deno-lint-ignore no-explicit-any
async function countUsed(sb: any, clientId: string, kind: ComposerKind, since: Date): Promise<number> {
  const { count, error } = await sb.from("composer_usage")
    .select("id", { count: "exact", head: true })
    .eq("client_account_id", clientId).eq("kind", kind).gte("created_at", since.toISOString());
  if (error) throw new Error(`usage lookup failed: ${error.message}`);
  return count ?? 0;
}

/** Current usage for both kinds, no reservation. */
// deno-lint-ignore no-explicit-any
export async function composerUsage(sb: any, client: ClientForQuota, now: Date = new Date()) {
  const { start, resetsAt } = composerPeriod(client.onboarded_at ?? client.created_at ?? now, now);
  const [t, i] = await Promise.all([countUsed(sb, client.id, "text", start), countUsed(sb, client.id, "image", start)]);
  return { text: quotaOf("text", client.tier, t, resetsAt), image: quotaOf("image", client.tier, i, resetsAt) };
}

export type Reservation =
  | { ok: true; id: string; quota: ComposerQuota }
  | { ok: false; quota: ComposerQuota };

/** Take one use. Counts after inserting, so concurrent calls cannot both squeeze under the limit. */
// deno-lint-ignore no-explicit-any
export async function reserveComposerUse(sb: any, client: ClientForQuota, kind: ComposerKind, now: Date = new Date()): Promise<Reservation> {
  const { start, resetsAt } = composerPeriod(client.onboarded_at ?? client.created_at ?? now, now);
  const { data, error } = await sb.from("composer_usage")
    .insert({ client_account_id: client.id, kind }).select("id").single();
  if (error || !data) throw new Error(`could not record usage: ${error?.message ?? "no row"}`);
  const used = await countUsed(sb, client.id, kind, start);
  const quota = quotaOf(kind, client.tier, used, resetsAt);
  if (used > quota.limit) {
    await sb.from("composer_usage").delete().eq("id", data.id);
    return { ok: false, quota: { ...quota, used: quota.limit, remaining: 0 } };
  }
  return { ok: true, id: data.id, quota };
}

/** Give the use back (generation failed). Best effort. */
// deno-lint-ignore no-explicit-any
export async function releaseComposerUse(sb: any, id: string): Promise<void> {
  try { await sb.from("composer_usage").delete().eq("id", id); } catch (e) { console.error("composer usage release failed:", e); }
}
