// deno-lint-ignore-file no-explicit-any
import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import {
  claimsToPrompt, defaultStatus, isUsable, MAX_VALUE_CHARS, patchContextProfile, recordClaim, validateClaim,
  type Claim, type ClaimInput,
} from "./claims.ts";

const base: ClaimInput = { clientId: "c1", kind: "fact", subject: "service:roofing", predicate: "offers", value: "Roof repair", source: "owner" };
const claim = (o: Partial<Claim>): Claim => ({
  id: "x", kind: "fact", subject: "s", predicate: "p", value: "v", source_type: "owner", source_ref: null, quote: null,
  confidence: "medium", evidence_count: 1, status: "active", first_cycle_no: 1, last_confirmed_cycle: 1, valid_from: "2026-12-01", ...o,
});

Deno.test("a plain owner fact is valid", () => assertEquals(validateClaim(base), []));

Deno.test("a website claim needs its quote and its page", () => {
  assertEquals(validateClaim({ ...base, source: "website" }).length, 1);
  assertEquals(validateClaim({ ...base, source: "website", quote: "We fix roofs." }).length, 1);
  assertEquals(validateClaim({ ...base, source: "website", quote: "We fix roofs.", sourceRef: "https://x.com/a" }), []);
});

Deno.test("a learning needs a source_ref", () => {
  assertEquals(validateClaim({ ...base, kind: "learning", source: "cycle_review" }).length, 1);
  assertEquals(validateClaim({ ...base, kind: "learning", source: "cycle_review", sourceRef: "bet-1" }), []);
});

Deno.test("empty and oversize values are rejected", () => {
  assertEquals(validateClaim({ ...base, value: "   " }).length, 1);
  assertEquals(validateClaim({ ...base, value: "x".repeat(MAX_VALUE_CHARS + 1) }).length, 1);
});

Deno.test("a proposed claim cannot replace an active one", () => {
  assertEquals(validateClaim({ ...base, replaces: "old", status: "proposed" }).length, 1);
});

Deno.test("a person's word is active at once; inferred facts wait to be confirmed", () => {
  assertEquals(defaultStatus({ kind: "fact", source: "owner" }), "active");
  assertEquals(defaultStatus({ kind: "rule", source: "client_feedback" }), "active");
  assertEquals(defaultStatus({ kind: "fact", source: "website" }), "proposed");
  assertEquals(defaultStatus({ kind: "preference", source: "agent" }), "proposed");
  assertEquals(defaultStatus({ kind: "learning", source: "cycle_review" }), "active");
  assertEquals(defaultStatus({ kind: "fact", source: "website", status: "active" }), "active");
});

Deno.test("a learning is only usable once repeated; a person's word never needs repeating", () => {
  assertEquals(isUsable(claim({ kind: "learning", source_type: "cycle_review", evidence_count: 1 })), false);
  assertEquals(isUsable(claim({ kind: "learning", source_type: "cycle_review", evidence_count: 2 })), true);
  assertEquals(isUsable(claim({ kind: "learning", source_type: "client_feedback", evidence_count: 1 })), true);
  assertEquals(isUsable(claim({ kind: "fact", status: "proposed" })), false);
  assertEquals(isUsable(claim({ kind: "fact", status: "superseded" })), false);
});

Deno.test("the prompt puts rules first and drops low-priority sections whole when over budget", () => {
  const cs = [
    claim({ kind: "learning", value: "Short posts did best" }),
    claim({ kind: "rule", value: "Never use exclamation marks" }),
    claim({ kind: "fact", value: "Family owned since 1998" }),
  ];
  const full = claimsToPrompt(cs);
  assertEquals(full.indexOf("STANDING RULES") < full.indexOf("VERIFIED FACTS"), true);
  assertEquals(full.indexOf("VERIFIED FACTS") < full.indexOf("WHAT HAS WORKED"), true);
  const tight = claimsToPrompt(cs, 90);
  assertEquals(tight.includes("Never use exclamation marks"), true);
  assertEquals(tight.includes("Short posts did best"), false);
  assertEquals(tight.includes("omitted for length"), true);
  assertEquals(claimsToPrompt([]), "");
});

Deno.test("recordClaim refuses an invalid claim without calling the database", async () => {
  let called = false;
  const db: any = { rpc: () => { called = true; return Promise.resolve({ data: null, error: null }); } };
  let threw = false;
  try { await recordClaim(db, { ...base, source: "website" }); } catch { threw = true; }
  assertEquals(threw, true);
  assertEquals(called, false);
});

Deno.test("recordClaim passes the defaulted status and returns the RPC result", async () => {
  let args: any;
  const db: any = { rpc: (_n: string, a: any) => { args = a; return Promise.resolve({ data: { outcome: "created", id: "n1", replaced: null }, error: null }); } };
  const r = await recordClaim(db, { ...base, source: "website", quote: "We fix roofs.", sourceRef: "https://x.com/a" });
  assertEquals(r.outcome, "created");
  assertEquals(args.p_status, "proposed");
  assertEquals(args.p_source_type, "website");
});

Deno.test("database errors surface", async () => {
  const db: any = { rpc: () => Promise.resolve({ data: null, error: { message: "boom" } }) };
  let msg = "";
  try { await patchContextProfile(db, "c1", { a: 1 }); } catch (e) { msg = (e as Error).message; }
  assertEquals(msg, "patch_context_profile failed: boom");
});
