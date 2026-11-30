import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { dedupeActions, sameFix } from "../../../../src/lib/dedupeActions.ts";

// The nine actions a real quick report showed (navtech.io, 12 Nov 2026): six distinct fixes, three repeated.
const REAL = [
  "Add Alt Text to Images",
  "Add Contact Form on Homepage",
  "Add Trust Signals",
  "Add alt text to all images missing descriptions.",
  "Ensure homepage has a contact/lead capture form.",
  "Improve content depth on pages flagged as thin.",
  "Add trust signals and credibility indicators site-wide.",
  "A/B test CTA (a button or link asking visitors to take action) placements and messaging to optimize conversions.",
  "Conduct performance audits to maintain 100% technical score.",
];

Deno.test("dedupeActions: the real nine become the six distinct fixes, first wording kept, order kept", () => {
  assertEquals(dedupeActions(REAL.map((title) => ({ title }))).map((a) => a.title), [
    "Add Alt Text to Images",
    "Add Contact Form on Homepage",
    "Add Trust Signals",
    "Improve content depth on pages flagged as thin.",
    "A/B test CTA (a button or link asking visitors to take action) placements and messaging to optimize conversions.",
    "Conduct performance audits to maintain 100% technical score.",
  ]);
});

Deno.test("sameFix: different fixes sharing a generic word are not merged", () => {
  assertEquals(sameFix("Improve page speed on mobile", "Improve content depth on thin pages"), false);
  assertEquals(sameFix("Add a privacy policy page", "Add a contact form"), false);
  assertEquals(sameFix("Fix broken links", "Fix broken links"), true);
});

Deno.test("dedupeActions keeps the extra fields of the item it keeps", () => {
  const out = dedupeActions([{ title: "Add Alt Text to Images", tag: "Quick Win" }, { title: "Add alt text to all images", tag: "Medium Term" }]);
  assertEquals(out, [{ title: "Add Alt Text to Images", tag: "Quick Win" }]);
});
