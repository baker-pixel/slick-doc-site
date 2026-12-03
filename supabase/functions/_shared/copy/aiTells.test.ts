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

import { emailTellViolations } from "./aiTells.ts";

Deno.test("email tells add openers, sign-off filler and subject bait to the shared list", () => {
  const bad = [
    "I hope this email finds you well.",
    "Just checking in on my last note.",
    "Feel free to reach out with any questions.",
    "Great news! Your report is ready.",
    "You won't believe what we found.",
    "It's not about leads, it's about the right leads.",
  ];
  for (const s of bad) assert(emailTellViolations(s).length > 0, `should flag: ${s}`);
  assertEquals(emailTellViolations("Your report is ready. Book a 15 minute walkthrough this week?"), []);
});

import { replaceEmDashes } from "./aiTells.ts";

Deno.test("replaceEmDashes turns dashes into commas, drops leading and trailing ones, keeps en-dash ranges", () => {
  assertEquals(replaceEmDashes("Fresh daily \u2014 hand roasted."), "Fresh daily, hand roasted.");
  assertEquals(replaceEmDashes("clicks\u2014Orange Door can help"), "clicks, Orange Door can help");
  assertEquals(replaceEmDashes("Open 9\u20135 daily."), "Open 9\u20135 daily.");
  assertEquals(replaceEmDashes("\u2014 Sam, owner"), "Sam, owner");
  assertEquals(replaceEmDashes("Wait for it \u2014"), "Wait for it");
});
