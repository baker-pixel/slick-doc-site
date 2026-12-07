import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { buildKnowledge, pendingSuggestions } from "../../../../src/lib/knowledgeView.ts";

Deno.test("sections show only what exists, with where each line came from", () => {
  const s = buildKnowledge(
    { industry: "Roofing", website_summary: "fallback", context_profile: { business_summary: "We fix roofs.", services: ["Repairs"], tone: "friendly", never_say: ["cheap"], verified_facts: ["Family owned since 1990"] } },
    [],
  );
  assertEquals(s.map((x) => x.id), ["business", "voice"]);
  assertEquals(s[0].items[0], { text: "We fix roofs.", source: "Company Context" });
  assertEquals(s[0].items.map((i) => i.text), ["We fix roofs.", "Industry: Roofing", "Service: Repairs"]);
  assertEquals(s[1].items.map((i) => i.text), ["Tone: Friendly", "Never say: cheap", "May state as fact: Family owned since 1990"]);
});

Deno.test("falls back to the website summary, and an empty account yields nothing", () => {
  assertEquals(buildKnowledge({ website_summary: "From site" }, [])[0].items[0].text, "From site");
  assertEquals(buildKnowledge({}, []), []);
  assertEquals(buildKnowledge({ context_profile: null }, []), []);
});

Deno.test("only active rules and preferences are instructions; facts keep their quote and page", () => {
  const s = buildKnowledge({}, [
    { kind: "rule", value: "No exclamation marks", source_type: "owner", status: "active" },
    { kind: "preference", value: "Short captions", source_type: "client_feedback", status: "active" },
    { kind: "rule", value: "Proposed rule", source_type: "agent", status: "proposed" },
    { kind: "learning", value: "Keep: Tuesdays", source_type: "cycle_review", status: "active" },
    { kind: "fact", value: "Open Mon-Fri", source_type: "website", quote: "Open Monday to Friday", source_ref: "https://x.com/contact", status: "proposed" },
  ]);
  const ins = s.find((x) => x.id === "instructions")!;
  assertEquals(ins.items, [{ text: "No exclamation marks", source: "You told us" }, { text: "Short captions", source: "From your feedback" }]);
  assertEquals(s.find((x) => x.id === "business")!.items[0], { text: "Open Mon-Fri", source: "From your website", quote: "Open Monday to Friday", url: "https://x.com/contact" });
  assertEquals(JSON.stringify(s).includes("Tuesdays"), false); // our own inferences never reach the client
});

Deno.test("pending website findings are counted across fields", () => {
  assertEquals(pendingSuggestions({ context_profile: { website_suggestions: { services: [{}, {}], industry: [{}], location: undefined } } }), 3);
  assertEquals(pendingSuggestions({}), 0);
});

Deno.test("a fact or never-say word held both in the profile and as a claim is listed once", () => {
  const s = buildKnowledge(
    { context_profile: { verified_facts: ["Family owned"], never_say: ["cheap"] } },
    [
      { kind: "fact", value: "Family owned", source_type: "website", quote: "We are family owned", source_ref: "https://x.com", status: "active" },
      { kind: "rule", value: "Never say: cheap", source_type: "owner", status: "active" },
    ],
  );
  const all = s.flatMap((x) => x.items.map((i) => i.text));
  assertEquals(all.filter((t) => /family owned/i.test(t)).length, 1);
  assertEquals(all.filter((t) => /never say: cheap/i.test(t)).length, 1);
  assertEquals(s.find((x) => x.id === "business")!.items[0].quote, "We are family owned"); // the copy that is kept carries the evidence
});
