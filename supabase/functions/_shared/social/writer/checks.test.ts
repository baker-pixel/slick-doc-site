import { assert, assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { captionProblems, finishCaption, fitToLimit } from "./checks.ts";

Deno.test("a long caption is cut at a sentence end", () => {
  const out = fitToLimit("A short sentence. ".repeat(30), "twitter");
  assert(out.length <= 270 && out.endsWith("."));
});

Deno.test("a rewrite is repaired and checked like a first draft", () => {
  assertEquals(finishCaption("We ship on Fridays...", "twitter", "Acme"), "We ship on Fridays");
  const problems = captionProblems("I love this.", { platform: "twitter", businessName: "Acme" });
  assert(problems.some((p) => p.includes('"I" or "me"')));
  assert(problems.some((p) => p.includes("never names Acme")));
});
