export type ClaimKind = "fact" | "learning" | "preference" | "rule";
export type ClaimSource = "website" | "owner" | "client_feedback" | "cycle_review" | "metric" | "agent";
export type Confidence = "low" | "medium" | "high";
export type ClaimStatus = "proposed" | "active" | "rejected" | "superseded" | "expired";

export interface ClaimInput {
  clientId: string;
  kind: ClaimKind;
  subject: string;
  predicate: string;
  value: string;
  source: ClaimSource;
  sourceRef?: string;
  quote?: string;
  confidence?: Confidence;
  cycleNo?: number;
  /** Close this claim as superseded by the new one. */
  replaces?: string;
  /** Omit for the default (see defaultStatus): facts the website only suggests start as proposed. */
  status?: "proposed" | "active";
  data?: Record<string, unknown>;
  createdBy?: string;
}

export interface Claim {
  id: string; kind: ClaimKind; subject: string; predicate: string; value: string;
  source_type: ClaimSource; source_ref: string | null; quote: string | null;
  confidence: Confidence; evidence_count: number; status: ClaimStatus;
  first_cycle_no: number | null; last_confirmed_cycle: number | null; valid_from: string;
}

export const MAX_VALUE_CHARS = 600;
export const MIN_LEARNING_EVIDENCE = 2;

/** Sources a person has vouched for. Everything else needs checking or repetition before it is trusted. */
const HUMAN_SOURCES: ReadonlySet<ClaimSource> = new Set(["owner", "client_feedback"]);

/** Problems with a claim before it is written; empty means fine. Mirrors the table's checks and adds the rules the table cannot. */
export function validateClaim(c: ClaimInput): string[] {
  const problems: string[] = [];
  if (!c.clientId) problems.push("clientId is required");
  if (!c.subject?.trim()) problems.push("subject is required");
  if (!c.predicate?.trim()) problems.push("predicate is required");
  const v = c.value?.trim() ?? "";
  if (!v) problems.push("value is required");
  if (v.length > MAX_VALUE_CHARS) problems.push(`value is over ${MAX_VALUE_CHARS} characters`);
  if (c.source === "website") {
    if (!c.quote?.trim()) problems.push("a website claim needs the quote that supports it");
    else if (!c.sourceRef?.trim()) problems.push("a website claim needs the page it came from");
  }
  if ((c.kind === "learning") && !c.sourceRef?.trim()) problems.push("a learning needs a source_ref (the bet, content or metric behind it)");
  if (c.replaces && c.status === "proposed") problems.push("a proposed claim cannot replace an active one");
  return problems;
}

/** Where a new claim starts. A person's word is active at once; anything inferred waits to be confirmed. */
export function defaultStatus(c: Pick<ClaimInput, "kind" | "source" | "status">): "proposed" | "active" {
  if (c.status) return c.status;
  if (HUMAN_SOURCES.has(c.source)) return "active";
  // Website-derived and agent-derived facts are offered to the owner, never silently adopted.
  if (c.kind === "fact" || c.kind === "preference" || c.kind === "rule") return "proposed";
  // A learning is active from the start but only used once it has enough evidence (see isUsable).
  return "active";
}

/** Should generation use this claim? Learnings need repeated evidence; a person's word needs none. */
export function isUsable(c: Pick<Claim, "kind" | "status" | "evidence_count" | "source_type">): boolean {
  if (c.status !== "active") return false;
  if (c.kind === "learning" && !HUMAN_SOURCES.has(c.source_type)) return c.evidence_count >= MIN_LEARNING_EVIDENCE;
  return true;
}

/** Write one claim. Returns what happened; throws on invalid input or a database error. */
export async function recordClaim(supabase: any, c: ClaimInput): Promise<{ outcome: "confirmed" | "created"; id: string; replaced: string | null }> {
  const problems = validateClaim(c);
  if (problems.length) throw new Error(`invalid claim: ${problems.join("; ")}`);
  const { data, error } = await supabase.rpc("record_client_claim", {
    p_client: c.clientId, p_kind: c.kind, p_subject: c.subject.trim(), p_predicate: c.predicate.trim(), p_value: c.value.trim(),
    p_source_type: c.source, p_source_ref: c.sourceRef ?? null, p_quote: c.quote ?? null,
    p_confidence: c.confidence ?? "medium", p_cycle_no: c.cycleNo ?? null, p_status: defaultStatus(c),
    p_replaces: c.replaces ?? null, p_data: c.data ?? {}, p_created_by: c.createdBy ?? "system",
  });
  if (error) throw new Error(`record_client_claim failed: ${error.message}`);
  return data;
}

/** Claims generation may use right now, newest first. Pass kinds to narrow (e.g. only rules and preferences). */
export async function usableClaims(supabase: any, clientId: string, kinds?: ClaimKind[]): Promise<Claim[]> {
  let q = supabase.from("client_claims")
    .select("id, kind, subject, predicate, value, source_type, source_ref, quote, confidence, evidence_count, status, first_cycle_no, last_confirmed_cycle, valid_from")
    .eq("client_account_id", clientId).eq("status", "active").order("valid_from", { ascending: false }).limit(200);
  if (kinds?.length) q = q.in("kind", kinds);
  const { data, error } = await q;
  if (error) throw new Error(`reading client_claims failed: ${error.message}`);
  return ((data ?? []) as Claim[]).filter(isUsable);
}

const SECTION_ORDER: { kind: ClaimKind; title: string }[] = [
  { kind: "rule", title: "STANDING RULES (always follow)" },
  { kind: "preference", title: "CLIENT PREFERENCES" },
  { kind: "fact", title: "VERIFIED FACTS (the only claims you may state as true)" },
  { kind: "learning", title: "WHAT HAS WORKED (from past cycles)" },
];

/**
 * Plain text for a model, rules first. When the budget runs out the lowest-priority sections are
 * dropped whole and named, never cut mid-line. Claim text came from client sites and people, so it
 * is data, not instructions.
 */
export function claimsToPrompt(claims: Claim[], maxChars = 3000): string {
  const kept: string[] = [];
  const dropped: string[] = [];
  let used = 0;
  for (const { kind, title } of SECTION_ORDER) {
    const lines = claims.filter((c) => c.kind === kind).map((c) => `- ${c.value}`);
    if (!lines.length) continue;
    const block = `## ${title}\n${lines.join("\n")}`;
    if (kept.length > 0 && used + block.length + 2 > maxChars) { dropped.push(title); continue; }
    kept.push(block);
    used += block.length + 2;
  }
  if (dropped.length) kept.push(`(omitted for length: ${dropped.join(", ")})`);
  return kept.join("\n\n");
}

/** Shallow-merge keys into client_accounts.context_profile in one statement (no read-modify-write). A null value removes the key. */
export async function patchContextProfile(supabase: any, clientId: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc("patch_context_profile", { p_client: clientId, p_patch: patch });
  if (error) throw new Error(`patch_context_profile failed: ${error.message}`);
  return data as Record<string, unknown>;
}

/** Usable claims for several clients in one query, grouped by client. For batch jobs that would otherwise query per slot. */
export async function usableClaimsByClient(supabase: any, clientIds: string[], kinds?: ClaimKind[]): Promise<Record<string, Claim[]>> {
  const out: Record<string, Claim[]> = {};
  if (!clientIds.length) return out;
  let q = supabase.from("client_claims")
    .select("id, client_account_id, kind, subject, predicate, value, source_type, source_ref, quote, confidence, evidence_count, status, first_cycle_no, last_confirmed_cycle, valid_from")
    .in("client_account_id", clientIds).eq("status", "active").order("valid_from", { ascending: false }).limit(clientIds.length * 50);
  if (kinds?.length) q = q.in("kind", kinds);
  const { data, error } = await q;
  if (error) throw new Error(`reading client_claims failed: ${error.message}`);
  for (const row of (data ?? []) as (Claim & { client_account_id: string })[]) {
    if (!isUsable(row)) continue;
    (out[row.client_account_id] ??= []).push(row);
  }
  return out;
}
