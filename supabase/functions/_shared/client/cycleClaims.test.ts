// deno-lint-ignore-file no-explicit-any
import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { claimLines, claimsFromFeedback, claimsFromVerdicts, contradicted } from "./cycleClaims.ts";
import { validateClaim } from "./claims.ts";

const bet = (id: string, change: string): any => ({ id, hypothesis: "h", change, scope: "social", metric: "posts", evidence: "e" });
const review = (mode: string, verdicts: any[]): any => ({ mode, verdicts });

Deno.test("only judged bets in live mode become learnings, each citing its bet", () => {
  const prior = [bet("c1-b1", "post Tuesdays"), bet("c1-b2", "shorter captions"), bet("c1-b3", "more video")];
  const v = [{ bet_id: "c1-b1", verdict: "worked", evidence: "x" }, { bet_id: "c1-b2", verdict: "failed", evidence: "y" }, { bet_id: "c1-b3", verdict: "inconclusive", evidence: "z" }];
  const out = claimsFromVerdicts(review("live", v), prior, 2);
  assertEquals(out.map((c) => c.value), ["Keep: post Tuesdays", "Stop: shorter captions"]);
  assertEquals(out.map((c) => c.sourceRef), ["c1-b1", "c1-b2"]);
  assertEquals(claimsFromVerdicts(review("shadow", v), prior, 2), []);
  for (const c of out) assertEquals(validateClaim({ ...c, clientId: "x" }), []); // passes the same checks the table enforces
});

Deno.test("an unknown bet id is ignored", () => {
  assertEquals(claimsFromVerdicts(review("live", [{ bet_id: "nope", verdict: "worked", evidence: "" }]), [bet("a", "b")], 1), []);
});

Deno.test("client feedback is quoted, deduplicated, capped, and valid", () => {
  const out = claimsFromFeedback(["Too salesy", "too  salesy ", "Use our logo", "", "a", "b", "c", "d"], 3);
  assertEquals(out.length, 5);
  assertEquals(out[0].value, "Client feedback: Too salesy");
  assertEquals(out[0].quote, "Too salesy");
  assertEquals(out[0].source, "client_feedback");
  for (const c of out) assertEquals(validateClaim({ ...c, clientId: "x" }), []);
  assertEquals(claimsFromFeedback(undefined, 1), []);
});

Deno.test("a change cannot be both kept and stopped", () => {
  const held: any[] = [{ id: "k1", kind: "learning", value: "Keep: post Tuesdays" }, { id: "k2", kind: "learning", value: "Stop: other" }];
  assertEquals(contradicted({ value: "Stop: post Tuesdays" } as any, held), ["k1"]);
  assertEquals(contradicted({ value: "Keep: other" } as any, held), ["k2"]);
  assertEquals(contradicted({ value: "Keep: post Tuesdays" } as any, held), []);
  assertEquals(contradicted({ value: "Client feedback: x" } as any, held), []);
});

Deno.test("claim lines put rules first, skip what is already listed, and cap", () => {
  const cs: any[] = [{ kind: "learning", value: "Keep: a" }, { kind: "rule", value: "Never mention pricing" }, { kind: "learning", value: "Stop: b" }];
  assertEquals(claimLines(cs, ["keep: A"]), ["Never mention pricing", "Stop: b"]);
  assertEquals(claimLines(cs, [], 1), ["Never mention pricing"]);
});
