// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { planPostImage, type PlanDeps } from "./postImage.ts";

const client = { id: "c1", business_name: "Acme", context_profile: { x: 1 } as Record<string, unknown> };
const ref = (n: number, kind = "product") => ({ kind, name: `r${n}`, type: "image/png", bytes: new Uint8Array(n) }) as any;

// Records what the planner asked of its dependencies.
function deps(over: { ad?: boolean; adUsedFallback?: boolean; refs?: any[] } = {}) {
  const calls: Record<string, any> = {};
  const d: PlanDeps = {
    withBrandDesign: async (_s: any, c: any) => ({ ...c, context_profile: { ...c.context_profile, brand_design: { headline: "Big Headline" } } }),
    adModeOn: () => over.ad ?? false,
    loadAdReferences: async () => { calls.loaded = true; return over.refs ?? []; },
    buildAdImage: async (_c: any, _p: any, refs: any, _l: any, fixed?: string) => {
      calls.adFixed = fixed; calls.adRefs = refs;
      return { prompt: "AD", styleId: "ad_template", concept: "angle | scene", usedFallback: !!over.adUsedFallback, fallbackPrompt: "AD-NOREFS" };
    },
    buildCreativeImage: async (_c: any, _p: any, _l: any, fixed?: any) => {
      calls.creativeFixed = fixed;
      return { prompt: "CREATIVE", styleId: "documentary", concept: "a scene", usedFallback: false };
    },
  } as any;
  return { d, calls };
}
const post = (platform: string) => ({ title: "t", content: "c", platform });

Deno.test("a plain post gets a creative image on its own platform's canvas, headline carried through", async () => {
  const { d } = deps();
  const p = await planPostImage({}, client, post("linkedin"), { ledger: [] }, d);
  assertEquals([p.prompt, p.isAd, p.canvas, p.refs.length, p.headline], ["CREATIVE", false, "linkedin", 0, "Big Headline"]);
});

Deno.test("ad mode on Instagram/Facebook uses the ad template on the 4:5 canvas with references", async () => {
  const { d } = deps({ ad: true, refs: [ref(10, "logo"), ref(20)] });
  for (const platform of ["instagram", "facebook"]) {
    const p = await planPostImage({}, client, post(platform), { ledger: [] }, d);
    assertEquals([p.isAd, p.canvas, p.refs.length, p.fallbackPrompt], [true, "instagram", 2, "AD-NOREFS"]);
  }
  // LinkedIn is never an ad slot, even with ad mode on.
  const li = await planPostImage({}, client, post("linkedin"), { ledger: [] }, d);
  assertEquals([li.isAd, li.canvas], [false, "linkedin"]);
});

Deno.test("when the ad brief falls back, the post gets a creative image, no references, own canvas", async () => {
  const { d } = deps({ ad: true, adUsedFallback: true, refs: [ref(10)] });
  const p = await planPostImage({}, client, post("instagram"), { ledger: [] }, d);
  assertEquals([p.prompt, p.isAd, p.refs.length, p.canvas, p.fallbackPrompt], ["CREATIVE", false, 0, "instagram", undefined]);
});

Deno.test("an ad slot is deferred, before loading references, when the caller's budget is used up", async () => {
  const { d, calls } = deps({ ad: true, refs: [ref(10)] });
  const p = await planPostImage({}, client, post("instagram"), { ledger: [], canTakeAdSlot: () => false }, d);
  assert(p.deferred);
  assertEquals(calls.loaded, undefined);
  // A non-ad post is not affected by the ad budget.
  const li = await planPostImage({}, client, post("linkedin"), { ledger: [], canTakeAdSlot: () => false }, d);
  assertEquals(li.deferred, false);
});

Deno.test("references are kept in order until the byte budget runs out", async () => {
  const { d } = deps({ ad: true, refs: [ref(40, "logo"), ref(40), ref(40)] });
  const p = await planPostImage({}, client, post("instagram"), { ledger: [], maxRefBytes: 100 }, d);
  assertEquals(p.refs.map((r) => r.name), ["r40", "r40"]);
});

Deno.test("a saved concept is reused on retry; a saved ad concept goes to the ad builder only", async () => {
  const plain = deps();
  await planPostImage({}, client, post("linkedin"), { ledger: [], stored: { concept: "old", styleId: "documentary" } }, plain.d);
  assertEquals(plain.calls.creativeFixed, { concept: "old", styleId: "documentary" });

  const ad = deps({ ad: true });
  await planPostImage({}, client, post("instagram"), { ledger: [], stored: { concept: "angle | scene", styleId: "ad_template" } }, ad.d);
  assertEquals(ad.calls.adFixed, "angle | scene");
  // A saved ad concept is not a creative-image concept: never handed to the creative builder.
  const adFallback = deps({ ad: true, adUsedFallback: true });
  await planPostImage({}, client, post("instagram"), { ledger: [], stored: { concept: "angle | scene", styleId: "ad_template" } }, adFallback.d);
  assertEquals(adFallback.calls.creativeFixed, undefined);
});

Deno.test("a rejected image (regenerate) never reuses the saved concept", async () => {
  const plain = deps();
  await planPostImage({}, client, post("linkedin"), { ledger: [], regenerate: true, stored: { concept: "old", styleId: "documentary" } }, plain.d);
  assertEquals(plain.calls.creativeFixed, undefined);
  const ad = deps({ ad: true });
  await planPostImage({}, client, post("instagram"), { ledger: [], regenerate: true, stored: { concept: "angle | scene", styleId: "ad_template" } }, ad.d);
  assertEquals(ad.calls.adFixed, undefined);
});
