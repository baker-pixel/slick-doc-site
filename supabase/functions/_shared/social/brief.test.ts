import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { makeBrief } from "./brief.ts";

Deno.test("a brief leaves out what is unknown and falls back to the angle for its topic", () => {
  assertEquals(makeBrief({ channel: "linkedin", audience: "coaches", angle: "debrief first", theme: "" }), {
    angle: "debrief first", topic: "debrief first", channel: "linkedin", audience: "coaches",
  });
});
