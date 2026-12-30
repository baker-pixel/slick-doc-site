import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { imageSizeForPlatform } from "./socialImagePrompt.ts";

const dims = (s: string) => s.split("x").map(Number) as [number, number];

Deno.test("each platform gets the ratio its feed shows uncropped", () => {
  const ratio = (p: string) => { const [w, h] = dims(imageSizeForPlatform(p)); return w / h; };
  assertEquals(ratio("instagram"), 4 / 5);
  assertEquals(ratio("facebook"), 4 / 5);
  assertEquals(ratio("twitter"), 16 / 9);
  assert(Math.abs(ratio("linkedin") - 1.91) < 0.02, "LinkedIn is ~1.91:1");
});

Deno.test("every canvas satisfies gpt-image-2's limits", () => {
  for (const p of ["instagram", "facebook", "linkedin", "twitter", "unknown", ""]) {
    const [w, h] = dims(imageSizeForPlatform(p));
    assertEquals(w % 16, 0, `${p} width divisible by 16`);
    assertEquals(h % 16, 0, `${p} height divisible by 16`);
    assert(Math.max(w, h) / Math.min(w, h) <= 3, `${p} ratio within 3:1`);
    assert(w * h >= 655_360 && w * h <= 8_294_400, `${p} pixel count in range`);
  }
});

Deno.test("platform names are matched case-insensitively; unknown falls back to square", () => {
  assertEquals(imageSizeForPlatform("Twitter"), "1536x864");
  assertEquals(imageSizeForPlatform("tiktok"), "1024x1024");
});
