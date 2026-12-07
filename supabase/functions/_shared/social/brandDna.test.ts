import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { buildBrandDna, contrast, headlineScale, hexName, overlayProblems, promptColours, type BrandRow } from "./brandDna.ts";

const row = (asset_type: string, name: string, metadata: Record<string, unknown> = {}, extra: Partial<BrandRow> = {}): BrandRow =>
  ({ asset_type, name, metadata, confirmed: true, ...extra });

// Resonant's real confirmed rows.
const RESONANT: BrandRow[] = [
  row("color", "#182838", { hex: "#182838" }),
  row("color", "#f8f8e8", { hex: "#f8f8e8" }),
  row("color", "#f8f8f8", { hex: "#f8f8f8" }),
  row("font", "Source Serif 4", { value: "Source Serif 4" }),
  row("logo", "Logo", {}, { file_path: "abc/scraped-logo.png" }),
  row("brand_voice", "Tagline", { sub_type: "tagline", value: "resonant personality - your ai personality coach" }),
  row("brand_voice", "CTA Style", { sub_type: "cta_style", value: "clear, action-oriented" }),
  row("brand_voice", "Tone Descriptors", { sub_type: "tone_descriptors", value: ["authoritative", "supportive"] }),
];

Deno.test("reads Resonant's brand rows", () => {
  const d = buildBrandDna(RESONANT);
  assertEquals(d.ready, true);
  assertEquals(d.font, "Source Serif 4");
  assertEquals(d.logoPath, "abc/scraped-logo.png");
  assertEquals(d.ink, "#182838");
  assertEquals(d.paper, "#f8f8f8");
  assertEquals(d.tone, ["authoritative", "supportive"]);
  assertEquals(d.tagline?.startsWith("resonant personality"), true);
});

Deno.test("an ink-only brand gets a paper button with ink text", () => {
  const d = buildBrandDna(RESONANT);
  // #182838 is the only saturated colour and is also the ink: the button must not vanish into the footer.
  assertEquals(d.cta, { bg: "#f8f8f8", text: "#182838" });
  assertEquals(contrast(d.cta.bg, d.cta.text) > 7, true);
});

Deno.test("a saturated brand colour becomes the button, with readable text", () => {
  const d = buildBrandDna([row("color", "#e8590c", { hex: "#e8590c" }), row("color", "#1a1a1a", { hex: "#1a1a1a" })]);
  assertEquals(d.cta.bg, "#e8590c");
  assertEquals(contrast(d.cta.bg, d.cta.text) >= 3, true);
});

Deno.test("unconfirmed rows are not brand", () => {
  const d = buildBrandDna([{ asset_type: "color", name: "#ff0000", metadata: { hex: "#ff0000" }, confirmed: false }]);
  assertEquals(d.colours, []);
  assertEquals(d.ready, false);
});

Deno.test("a logo row with no file is ignored, an odd font name is rejected", () => {
  const d = buildBrandDna([row("logo", "Logo"), row("font", "x; background:url(//evil)"), row("color", "#336699", { hex: "#336699" })]);
  assertEquals(d.logoPath, null);
  assertEquals(d.font, null);
});

Deno.test("colour names read like a person would say them", () => {
  assertEquals(hexName("#182838"), "deep navy");
  assertEquals(hexName("#f8f8e8"), "off-white");
  assertEquals(hexName("#e8590c"), "orange");
  assertEquals(promptColours(buildBrandDna(RESONANT)).includes("deep navy"), true);
});

Deno.test("overlay copy: length, numbers, dashes and never-say", () => {
  const post = { title: "Coaching", content: "Our report has 12 pages." };
  assertEquals(overlayProblems({ headline: "Your report, finally useful", cta: "Read the report" }, post), []);
  assertEquals(overlayProblems({ headline: "Hello", cta: "" }, post).length, 1);
  assertEquals(overlayProblems({ headline: "Boost results by 300% today", cta: "" }, post).length, 1);
  assertEquals(overlayProblems({ headline: "A quick tip, nothing more", cta: "" }, post), []);
  assertEquals(overlayProblems({ headline: "Twelve pages of 12 insights", cta: "" }, post), []);
  assertEquals(overlayProblems({ headline: "Coaching for you — always", cta: "" }, post).length, 1);
  assertEquals(overlayProblems({ headline: "Our personality test for hiring", cta: "" }, post, ["Never say: personality test"]).length, 1);
  assertEquals(overlayProblems({ headline: "Start now and see", cta: "Start your free trial today please" }, post).length, 1);
});

Deno.test("short headlines run larger, landscape smaller", () => {
  assertEquals(headlineScale("Build your squad", false) > headlineScale("A much longer headline that wraps a lot", false), true);
  assertEquals(headlineScale("Build your squad", true) < headlineScale("Build your squad", false), true);
});

Deno.test("overlay copy: slogan verbs and invented offers are rejected", () => {
  const post = { title: "Reports", content: "Managers leave personality reports untouched." };
  assertEquals(overlayProblems({ headline: "Transform your team's potential", cta: "" }, post).length, 2);
  assertEquals(overlayProblems({ headline: "Reports nobody reads", cta: "Start your free trial" }, post).length >= 1, true);
  assertEquals(overlayProblems({ headline: "Reports nobody reads", cta: "Read the guide" }, post), []);
  // The post itself offers a free trial, so the button may say so.
  assertEquals(overlayProblems({ headline: "Reports nobody reads", cta: "Start your free trial" }, { content: "Try it with a free trial." }), []);
});
