import { assert, assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { aiTellViolations } from "./aiTells.ts";

Deno.test("flags each shared AI tell", () => {
  const bad = [
    "It's not about posting more, it's about posting right.",
    "Not because you lack time. Because the tools are scattered.",
    "No contracts, no setup fees, no hassle.",
    "The result? More bookings.",
    "The best part: it keeps learning.",
    "Say goodbye to guesswork.",
    "Here's the thing about local search.",
    "Take your marketing to the next level.",
  ];
  for (const s of bad) assert(aiTellViolations(s).length > 0, `should flag: ${s}`);
});

Deno.test("plain copy passes", () => {
  const ok = [
    "How do new people find your classes? No card needed to try it.",
    "That is not a problem we see often, but how do you track bookings today?",
    "We roast on Tuesdays and open the doors at 8.",
  ];
  for (const s of ok) assertEquals(aiTellViolations(s), [], `should pass: ${s}`);
});
