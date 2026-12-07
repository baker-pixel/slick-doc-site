// deno-lint-ignore-file no-explicit-any
// Phase 3 of docs/client-progress-redesign.md: what a closed cycle taught us becomes claims
// (docs/client-knowledge.md), with provenance, so the next plan reads evidence instead of loose strings.
//   bet verdicts   -> "Keep: ..." / "Stop: ..." learnings (only verdicts the sample-size rule already allowed)
//   client feedback -> learnings from the client's own words, quoted
// Pure builders here; recordCycleClaims does the writes and never throws into rollover.
import type { Bet, Review } from "./cycleReview.ts";
import { recordClaim, type Claim, type ClaimInput } from "./claims.ts";

type Draft = Omit<ClaimInput, "clientId">;

const KEEP = "Keep: ";
const STOP = "Stop: ";

/** One learning per bet the review could actually judge. "inconclusive" teaches nothing and is skipped. */
export function claimsFromVerdicts(review: Pick<Review, "verdicts" | "mode">, prior: Bet[], cycleNo: number): Draft[] {
  if (review.mode !== "live") return []; // shadow mode only stores the review, as before
  const byId = new Map(prior.map((b) => [b.id, b]));
  const out: Draft[] = [];
  for (const v of review.verdicts) {
    const b = byId.get(v.bet_id);
    if (!b || (v.verdict !== "worked" && v.verdict !== "failed")) continue;
    out.push({
      kind: "learning", subject: `${b.scope}:${b.metric}`, predicate: v.verdict === "worked" ? "keep" : "stop",
      value: `${v.verdict === "worked" ? KEEP : STOP}${b.change}`,
      source: "cycle_review", sourceRef: b.id, confidence: "medium", cycleNo,
      data: { bet_id: b.id, hypothesis: b.hypothesis, verdict_evidence: v.evidence },
    });
  }
  return out;
}

/** The client's own rejection / change-request reasons, quoted. Human words, so active at once; they expire if never repeated. */
export function claimsFromFeedback(reasons: string[] | undefined, cycleNo: number): Draft[] {
  const seen = new Set<string>();
  const out: Draft[] = [];
  for (const raw of reasons ?? []) {
    const text = raw.replace(/\s+/g, " ").trim().slice(0, 300);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push({
      kind: "learning", subject: "social:client_feedback", predicate: "said",
      value: `Client feedback: ${text}`, quote: text,
      source: "client_feedback", sourceRef: `cycle:${cycleNo}:feedback`, confidence: "medium", cycleNo,
    });
  }
  return out.slice(0, 5);
}

/** The opposite learning for the same change, if one is held: a change cannot be both kept and stopped. */
export function contradicted(draft: Draft, held: Pick<Claim, "id" | "value" | "kind">[]): string[] {
  const flip = draft.value.startsWith(KEEP) ? STOP + draft.value.slice(KEEP.length)
    : draft.value.startsWith(STOP) ? KEEP + draft.value.slice(STOP.length) : null;
  return flip ? held.filter((c) => c.kind === "learning" && c.value === flip).map((c) => c.id) : [];
}

/** Lines for the planners' `learned` list: usable learnings, rules and preferences, minus what is already there. */
export function claimLines(claims: Pick<Claim, "kind" | "value">[], already: string[], max = 6): string[] {
  const have = new Set(already.map((s) => s.toLowerCase()));
  const out: string[] = [];
  for (const kind of ["rule", "preference", "learning"] as const) {
    for (const c of claims) {
      if (c.kind !== kind || have.has(c.value.toLowerCase())) continue;
      have.add(c.value.toLowerCase());
      out.push(c.value);
    }
  }
  return out.slice(0, max);
}

export interface RecordResult { recorded: number; superseded: number; errors: number }

/** Writes drafts for one client. Each draft is isolated: a failure is counted and logged, never thrown. */
export async function recordCycleClaims(supabase: any, clientId: string, drafts: Draft[]): Promise<RecordResult> {
  const res: RecordResult = { recorded: 0, superseded: 0, errors: 0 };
  if (!drafts.length) return res;
  let held: Claim[] = [];
  try {
    const { data } = await supabase.from("client_claims").select("id, kind, value")
      .eq("client_account_id", clientId).eq("status", "active").eq("kind", "learning");
    held = (data ?? []) as Claim[];
  } catch { /* contradiction check is best effort */ }
  for (const d of drafts) {
    try {
      for (const id of contradicted(d, held)) {
        const { data } = await supabase.rpc("close_client_claim", { p_client: clientId, p_claim: id, p_status: "superseded" });
        if (data) res.superseded++;
      }
      await recordClaim(supabase, { ...d, clientId });
      res.recorded++;
    } catch (e) {
      res.errors++;
      console.error("recordCycleClaims:", e instanceof Error ? e.message : e);
    }
  }
  return res;
}
