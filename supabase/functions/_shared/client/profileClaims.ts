// deno-lint-ignore-file no-explicit-any
// Step 2 of docs/client-knowledge.md: the facts a client states or accepts become claims, with provenance.
//   website findings (company_profile_runs.proposal.facts, each with its quote and page) -> PROPOSED fact claims
//   context_profile.verified_facts (what the client accepted or typed)                   -> ACTIVE fact claims
//   context_profile.never_say                                                            -> ACTIVE rule claims
// context_profile stays the place clients edit; this mirrors it, so claims never disagree with it for long.
// Nothing here is written twice: an existing claim is left alone, so evidence is not inflated by re-runs.
import { recordClaim, type ClaimInput } from "./claims.ts";

type Draft = Omit<ClaimInput, "clientId">;
export interface HeldClaim { id: string; kind: string; value: string; status: string; data?: Record<string, any> | null }
export interface ProposalFact { text: string; evidence?: { url?: string; quote?: string }[] }
export interface SyncPlan { record: Draft[]; close: string[] }

const FACT = { subject: "business:fact", predicate: "states" } as const;
const RULE = { subject: "voice:never_say", predicate: "avoid" } as const;
const MAX = 600;

/** Same normalisation as the table's value_key, so "same wording" means the same thing here and there. */
export const norm = (s: unknown): string => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const clip = (s: unknown): string => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, MAX);
/** `never_say` holds both words to avoid ("cheap") and whole instructions ("Always shorten posts"). An instruction is kept
 * as written only when it plainly is one (Always / Never / Don't / Avoid / Stop); everything else is what the field means, a
 * phrase to avoid, and gets the "Never say:" prefix. Verbs like "Use" or "Make" are ambiguous ("Use for hiring decisions"
 * is a phrase to avoid), so they are NOT treated as instructions. */
const IMPERATIVE = /^(always|never|do not|don't|dont|avoid|stop)\b/i;
export const ruleText = (entry: string): string => (IMPERATIVE.test(entry.trim()) ? entry.trim() : `Never say: ${entry.trim()}`);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(clip).filter(Boolean) : []);

/**
 * What to write and close so claims match the profile. `held` must include EVERY status for facts and
 * rules, so a finding a person already rejected is never proposed again.
 */
export function planProfileSync(input: { verifiedFacts: unknown; neverSay: unknown; proposal: ProposalFact[]; held: HeldClaim[]; cycleNo?: number }): SyncPlan {
  const verified = strings(input.verifiedFacts);
  const never = strings(input.neverSay);
  const verifiedSet = new Set(verified.map(norm));
  const neverSet = new Set(never.map((n) => norm(ruleText(n))));
  const byKind = (kind: string) => input.held.filter((h) => h.kind === kind);
  const facts = byKind("fact"), rules = byKind("rule");
  const has = (list: HeldClaim[], value: string, statuses?: string[]) =>
    list.some((h) => norm(h.value) === norm(value) && (!statuses || statuses.includes(h.status)));

  const record: Draft[] = [];
  const close: string[] = [];

  // Website findings waiting for a person: proposed, with the quote and page that support them.
  for (const f of input.proposal) {
    const text = clip(f?.text);
    const ev = f?.evidence?.[0];
    if (!text || !ev?.quote?.trim() || !ev?.url?.trim()) continue; // a website claim without its words is the fake fact this layer prevents
    if (has(facts, text) || verifiedSet.has(norm(text))) continue; // already held in any state, or accepted below
    record.push({ kind: "fact", ...FACT, value: text, source: "website", sourceRef: ev.url.trim(), quote: clip(ev.quote), confidence: "medium", status: "proposed", data: { mirrors: "verified_facts" }, cycleNo: input.cycleNo });
  }

  // What the client accepted or typed: active. A proposed finding they accepted is promoted, never duplicated.
  for (const v of verified) {
    if (has(facts, v, ["active"])) continue;
    const proposed = facts.find((h) => h.status === "proposed" && norm(h.value) === norm(v));
    const ev = input.proposal.find((f) => norm(f.text) === norm(v))?.evidence?.[0];
    if (proposed && ev?.quote && ev?.url) {
      record.push({ kind: "fact", ...FACT, value: v, source: "website", sourceRef: ev.url, quote: clip(ev.quote), confidence: "high", status: "active", data: { mirrors: "verified_facts" }, cycleNo: input.cycleNo });
    } else {
      record.push({ kind: "fact", ...FACT, value: v, source: "owner", confidence: "high", status: "active", data: { mirrors: "verified_facts" }, cycleNo: input.cycleNo });
    }
  }
  // A fact the client removed from their profile stops being held.
  for (const h of facts) {
    if (h.status === "active" && h.data?.mirrors === "verified_facts" && !verifiedSet.has(norm(h.value))) close.push(h.id);
  }

  // Never-say words are standing rules.
  for (const n of never) {
    const value = ruleText(n);
    if (has(rules, value, ["active"])) continue;
    record.push({ kind: "rule", ...RULE, value, source: "owner", confidence: "high", status: "active", data: { mirrors: "never_say" }, cycleNo: input.cycleNo });
  }
  for (const h of rules) {
    if (h.status === "active" && h.data?.mirrors === "never_say" && !neverSet.has(norm(h.value))) close.push(h.id);
  }

  return { record, close };
}

export interface SyncResult { recorded: number; closed: number; errors: number }

/** Mirrors one client's profile into claims. Each write is isolated; a failure is counted and logged, never thrown. */
export async function syncProfileClaims(supabase: any, clientId: string, cycleNo?: number): Promise<SyncResult> {
  const res: SyncResult = { recorded: 0, closed: 0, errors: 0 };
  const [acct, run, held] = await Promise.all([
    supabase.from("client_accounts").select("context_profile").eq("id", clientId).maybeSingle(),
    supabase.from("company_profile_runs").select("proposal").eq("client_account_id", clientId).eq("status", "complete").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("client_claims").select("id, kind, value, status, data").eq("client_account_id", clientId).in("kind", ["fact", "rule"]).limit(1000),
  ]);
  if (acct.error || held.error) throw new Error(`syncProfileClaims read failed: ${(acct.error ?? held.error).message}`);
  const cp = acct.data?.context_profile ?? {};
  const proposal: ProposalFact[] = Array.isArray(run.data?.proposal?.facts) ? run.data.proposal.facts : [];
  const plan = planProfileSync({ verifiedFacts: cp.verified_facts, neverSay: cp.never_say, proposal, held: held.data ?? [], cycleNo });

  for (const d of plan.record) {
    try { await recordClaim(supabase, { ...d, clientId }); res.recorded++; }
    catch (e) { res.errors++; console.error("syncProfileClaims record:", e instanceof Error ? e.message : e); }
  }
  for (const id of plan.close) {
    try {
      const { data } = await supabase.rpc("close_client_claim", { p_client: clientId, p_claim: id, p_status: "rejected" });
      if (data) res.closed++;
    } catch (e) { res.errors++; console.error("syncProfileClaims close:", e instanceof Error ? e.message : e); }
  }
  return res;
}
