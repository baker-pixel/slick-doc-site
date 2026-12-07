import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { assembleAdPrompt, adModeOn, cleanScene, type AdPromptArgs } from "./adCreative.ts";

const base: AdPromptArgs = {
  businessName: "Hey Girl Hey",
  tagline: "Your Safety Squad",
  product: "Safety app",
  angle: "identity: friends who have each other's backs",
  scene: "Three friends laugh together in a sunlit city park while one holds up a phone.",
  design: { headline: "Your safety isn't a solo mission", colours: ["pink", "pale pink"], hex: ["#ff6b9d", "#ffd1de"], paper: "off-white", ink: "deep pink", font: "Nunito", mood: ["playful", "reassuring"] },
  uiBrief: null,
  refs: [],
  cta: null,
  never: [],
};

Deno.test("the ad brief carries the structure of a real ad brief", () => {
  const p = assembleAdPrompt(base);
  for (const part of ["Brand: Hey Girl Hey", "Product/service: Safety app", "Marketing angle:", "Visual direction:", "Palette: #ff6b9d (pink)", "Typography:", "4:5 portrait"]) assertStringIncludes(p, part);
  assertStringIncludes(p, '"Your safety isn\'t a solo mission"');
});

Deno.test("no call-to-action means an explicit no-button instruction", () => {
  assertStringIncludes(assembleAdPrompt(base), "No button, no call-to-action pill");
  const withCta = assembleAdPrompt({ ...base, cta: "Build your squad" });
  assertStringIncludes(withCta, '"Build your squad"');
  assertEquals(withCta.includes("No button"), false);
});

Deno.test("reference images are explained to the model, screens only when supplied", () => {
  const plain = assembleAdPrompt(base);
  assertEquals(plain.includes("Reference image"), false);
  assertEquals(plain.includes("real screen"), false);
  const withRefs = assembleAdPrompt({ ...base, refs: [{ kind: "logo" }, { kind: "product" }, { kind: "product" }] });
  assertStringIncludes(withRefs, "Reference image 1 is the brand's logo mark");
  assertStringIncludes(withRefs, "real screens of the product");
  assertStringIncludes(withRefs, "never a different one");
});

Deno.test("a written screen description is used when there are no real screens", () => {
  const p = assembleAdPrompt({ ...base, uiBrief: "rounded sans type, blush gradients, a squad check-in card" });
  assertStringIncludes(p, "a squad check-in card");
  const both = assembleAdPrompt({ ...base, uiBrief: "x", refs: [{ kind: "product" }] });
  assertEquals(both.includes("described here"), false); // real screens win over the description
});

Deno.test("ad mode needs the opt-in, the template flag and a brand design", () => {
  const d = base.design;
  assertEquals(adModeOn({ brand_design: d, image_branding: true, ad_template: true } as any), true);
  assertEquals(adModeOn({ brand_design: d, image_branding: true } as any), false);
  assertEquals(adModeOn({ image_branding: true, ad_template: true } as any), false);
  assertEquals(adModeOn(undefined), false);
});

Deno.test("cleanScene drops sentences about text and quoted lines", () => {
  const raw = "Three women sit on a couch in soft light. The headline floats calmly in the upper third: \u201cYour safety circle, your way.\u201d One holds a mug. A sign reads welcome.";
  assertEquals(cleanScene(raw), "Three women sit on a couch in soft light. One holds a mug.");
});

Deno.test("a batched ad edit carries its references as data URLs on the ad canvas", async () => {
  const { buildGptImageEditBody } = await import("../../ai/gptImage.ts");
  const body = buildGptImageEditBody("an ad", "instagram", [{ bytes: new Uint8Array([137, 80, 78, 71]), type: "image/png", name: "logo-1.png" }]);
  assertEquals(body.model, "gpt-image-2");
  assertEquals(body.size, "1024x1280");
  assertEquals(body.images.length, 1);
  assertEquals(body.images[0].image_url, "data:image/png;base64,iVBORw==");
});
