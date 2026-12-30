import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { canRemoveImage, checkCaption, checkSchedule } from "./clientPostEdit.ts";

Deno.test("caption: trims, rejects empty/placeholder/non-string", () => {
  assertEquals(checkCaption("facebook", "  Hello there, this is a real caption.  "), { ok: true, content: "Hello there, this is a real caption." });
  assertEquals(checkCaption("facebook", "hi").ok, false);
  assertEquals(checkCaption("facebook", "[Auto-generated placeholder — content will be created by AI]").ok, false);
  assertEquals(checkCaption("facebook", null).ok, false);
});

Deno.test("caption: X is capped at 280, others are not", () => {
  const long = "a".repeat(300);
  assertEquals(checkCaption("twitter", long).ok, false);
  assertEquals(checkCaption("facebook", long).ok, true);
  assertEquals(checkCaption("facebook", "a".repeat(5001)).ok, false);
});

Deno.test("image: Instagram can't lose its image", () => {
  assertEquals(canRemoveImage("instagram"), false);
  assertEquals(canRemoveImage("facebook"), true);
});

Deno.test("schedule: past clamps to now, bad/too-far rejected", () => {
  const now = Date.parse("2026-12-10T10:00:00Z");
  assertEquals(checkSchedule("2026-12-11T09:00:00Z", now), { ok: true, iso: "2026-12-11T09:00:00.000Z" });
  assertEquals(checkSchedule("2026-12-01T09:00:00Z", now), { ok: true, iso: "2026-12-10T10:00:00.000Z" });
  assertEquals(checkSchedule("nope", now).ok, false);
  assertEquals(checkSchedule("2028-01-01T00:00:00Z", now).ok, false);
  assertEquals(checkSchedule(undefined, now).ok, false);
});
