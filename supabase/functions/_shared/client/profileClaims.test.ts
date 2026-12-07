// deno-lint-ignore-file no-explicit-any
import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { planProfileSync, ruleText } from "./profileClaims.ts";
import { ruleText as viewRuleText } from "../../../../src/lib/knowledgeView.ts";
import { validateClaim } from "./claims.ts";

const ev = (text: string) => ({ text, evidence: [{ url: "https://x.com/about", quote: `quote for ${text}` }] });
const plan = (o: any) => planProfileSync({ verifiedFacts: [], neverSay: [], proposal: [], held: [], ...o });

Deno.test("website findings are proposed with their quote and page; ones without evidence are skipped", () => {
  const p = plan({ proposal: [ev("Family owned"), { text: "No evidence" }, { text: "Empty quote", evidence: [{ url: "u", quote: " " }] }] });
  assertEquals(p.record.length, 1);
  assertEquals([p.record[0].status, p.record[0].source, p.record[0].sourceRef, p.record[0].quote], ["proposed", "website", "https://x.com/about", "quote for Family owned"]);
  assertEquals(validateClaim({ ...p.record[0], clientId: "c" }), []);
});

Deno.test("a finding already held in any state, even rejected, is never proposed again", () => {
  for (const status of ["proposed", "active", "rejected", "superseded"]) {
    assertEquals(plan({ proposal: [ev("Family owned")], held: [{ id: "1", kind: "fact", value: "family  OWNED", status }] }).record, []);
  }
});

Deno.test("an accepted finding is promoted with its quote; a typed fact is the owner's word", () => {
  const promoted = plan({ verifiedFacts: ["Family owned"], proposal: [ev("Family owned")], held: [{ id: "1", kind: "fact", value: "Family owned", status: "proposed" }] });
  assertEquals(promoted.record.map((r) => [r.status, r.source, !!r.quote]), [["active", "website", true]]);
  const typed = plan({ verifiedFacts: ["Open since 1990"] });
  assertEquals(typed.record.map((r) => [r.status, r.source]), [["active", "owner"]]);
  for (const r of [...promoted.record, ...typed.record]) assertEquals(validateClaim({ ...r, clientId: "c" }), []);
});

Deno.test("re-running changes nothing: active claims are left alone so evidence is not inflated", () => {
  const held = [{ id: "1", kind: "fact", value: "Open since 1990", status: "active", data: { mirrors: "verified_facts" } }, { id: "2", kind: "rule", value: "Never say: cheap", status: "active", data: { mirrors: "never_say" } }];
  assertEquals(plan({ verifiedFacts: ["Open since 1990"], neverSay: ["cheap"], held }), { record: [], close: [] });
});

Deno.test("never-say words become rules, and removed profile entries close their claims", () => {
  assertEquals(plan({ neverSay: ["cheap"] }).record.map((r) => [r.kind, r.value, r.status]), [["rule", "Never say: cheap", "active"]]);
  const held = [
    { id: "f", kind: "fact", value: "Old fact", status: "active", data: { mirrors: "verified_facts" } },
    { id: "r", kind: "rule", value: "Never say: old", status: "active", data: { mirrors: "never_say" } },
    { id: "keep", kind: "fact", value: "Told by admin", status: "active", data: {} }, // not mirrored from the profile: untouched
  ];
  assertEquals(plan({ held }).close.sort(), ["f", "r"]);
});

Deno.test("an instruction in never_say is kept as written, a bare word gets the prefix, and the portal agrees", () => {
  assertEquals(ruleText("Always shorten social posts to be concise"), "Always shorten social posts to be concise");
  assertEquals(ruleText("Never use a tone that sounds fearful."), "Never use a tone that sounds fearful.");
  assertEquals(ruleText("cheap"), "Never say: cheap");
  assertEquals(ruleText("real time tracking is available"), "Never say: real time tracking is available");
  for (const s of ["Always shorten posts", "Don't use emojis", "cheap", "Avoid jargon"]) assertEquals(viewRuleText(s), ruleText(s));
  const p = plan({ neverSay: ["Always shorten posts", "cheap"] });
  assertEquals(p.record.map((r) => r.value), ["Always shorten posts", "Never say: cheap"]);
  // re-running with those held changes nothing
  const held = p.record.map((r, i) => ({ id: String(i), kind: "rule", value: r.value, status: "active", data: { mirrors: "never_say" } }));
  assertEquals(plan({ neverSay: ["Always shorten posts", "cheap"], held }), { record: [], close: [] });
});

Deno.test("an ambiguous leading verb is a phrase to avoid, not an instruction", () => {
  assertEquals(ruleText("Use for hiring or selection decisions"), "Never say: Use for hiring or selection decisions");
  assertEquals(ruleText("Make guarantees"), "Never say: Make guarantees");
  assertEquals(ruleText("Avoid jargon"), "Avoid jargon");
  assertEquals(viewRuleText("Use for hiring or selection decisions"), ruleText("Use for hiring or selection decisions"));
});
