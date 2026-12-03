import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { aiBotAccess, aiBotAccessScore } from "./robotsAccess.ts";

Deno.test("no robots.txt or an open one lets every AI bot in", () => {
  assertEquals(aiBotAccessScore(""), 7);
  assertEquals(aiBotAccessScore("User-agent: *\nDisallow:\n"), 7);
});

Deno.test("blocking only training bots costs nothing", () => {
  const robots = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n";
  const a = aiBotAccess(robots);
  assertEquals(a.blockedTraining.sort(), ["ClaudeBot", "GPTBot"]);
  assertEquals(a.blockedSearch, []);
  assertEquals(aiBotAccessScore(robots), 7);
});

Deno.test("blocking a search bot is caught even though * allows everything", () => {
  const robots = "User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n";
  assertEquals(aiBotAccess(robots).blockedSearch, ["OAI-SearchBot"]);
  assertEquals(aiBotAccessScore(robots), 5);
});

Deno.test("a blanket block on * shuts out every AI bot without its own group", () => {
  const robots = "User-agent: *\nDisallow: /\n";
  assertEquals(aiBotAccessScore(robots), 0);
});

Deno.test("a named group replaces *: allowing PerplexityBot by name beats a blanket block", () => {
  const robots = "User-agent: PerplexityBot\nAllow: /\n\nUser-agent: *\nDisallow: /\n";
  assertEquals(aiBotAccess(robots).blockedSearch, ["OAI-SearchBot", "Claude-SearchBot"]);
});

Deno.test("stacked User-agent lines share one rule set and comments are ignored", () => {
  const robots = "# keep them out\nUser-agent: ChatGPT-User\nUser-agent: Claude-User\nDisallow: /\n";
  assertEquals(aiBotAccess(robots).blockedRetrieval, ["ChatGPT-User", "Claude-User"]);
});
