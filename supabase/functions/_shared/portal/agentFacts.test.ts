import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { ago, agentState, prospectFacts, seoFacts, socialFacts, sortByState, summaryLine } from "../../../../src/lib/agentFacts.ts";

const NOW = Date.UTC(2026, 11, 4, 12, 30);
const iso = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString();
const inDays = (d: number) => new Date(NOW + d * 86_400_000).toISOString();
const row = (status: string, over: Record<string, string | null> = {}) =>
  ({ status, published_at: null, scheduled_for: null, updated_at: iso(1), ...over });

Deno.test("social: counts this month's published posts and what is scheduled ahead", () => {
  const f = socialFacts([
    row("published", { published_at: iso(1) }),
    row("published", { published_at: iso(2) }),
    row("published", { published_at: iso(40) }), // last month
    row("scheduled", { scheduled_for: inDays(3) }),
    row("scheduled", { scheduled_for: inDays(-1) }), // overdue: not "ahead"
    row("draft"),
  ], NOW);
  assertEquals(f.tiles.map((t) => [t.label, t.value]), [["Published this month", "2"], ["Scheduled ahead", "1"]]);
  assertEquals(f.lastActivityAt, iso(1));
  assertEquals(f.warning, undefined);
});

Deno.test("social: recent failures raise a warning tile, old ones do not", () => {
  const f = socialFacts([row("failed", { updated_at: iso(2) }), row("failed", { updated_at: iso(3) }), row("failed", { updated_at: iso(60) })], NOW);
  assertEquals(f.tiles.at(-1)?.tone, "warn");
  assertEquals(f.tiles.at(-1)?.value, "2");
  assertEquals(f.warning?.startsWith("2 posts didn't publish"), true);
  assertEquals(socialFacts([row("failed", { updated_at: iso(60) })], NOW).warning, undefined);
});

Deno.test("social: a single failure uses the singular", () => {
  assertEquals(socialFacts([row("failed")], NOW).warning?.startsWith("1 post didn't publish"), true);
});

Deno.test("social: no rows reads as zeros, with no last activity", () => {
  const f = socialFacts([], NOW);
  assertEquals(f.tiles.map((t) => t.value), ["0", "0"]);
  assertEquals(f.lastActivityAt, null);
});

Deno.test("seo: shows the latest score, or says it has not scanned", () => {
  assertEquals(seoFacts({ score: 81.4, created_at: iso(1) }, 7).tiles.map((t) => t.value), ["81/100", "7"]);
  assertEquals(seoFacts(null, 0).tiles[0].value, "Not scanned yet");
  assertEquals(seoFacts({ score: null, created_at: iso(1) }, 0).tiles[0].value, "Not scanned yet");
});

Deno.test("prospect: uses the server stats, and is empty when they failed to load", () => {
  assertEquals(prospectFacts({ emailed: 40, opened: 12, replied: 3 }).tiles.map((t) => t.value), ["40", "12", "3"]);
  assertEquals(prospectFacts(null).tiles, []);
});

Deno.test("ago: plain wording and no crash on bad input", () => {
  assertEquals(ago(iso(0), NOW), "just now");
  assertEquals(ago(new Date(NOW - 3 * 3_600_000).toISOString(), NOW), "3 hours ago");
  assertEquals(ago(iso(1), NOW), "1 day ago");
  assertEquals(ago(null, NOW), null);
  assertEquals(ago("not a date", NOW), null);
});

Deno.test("state: a blocker or a warning outranks the project status", () => {
  assertEquals(agentState({ projectStatus: "in_progress" }), "working");
  assertEquals(agentState({ projectStatus: "in_progress", warning: "x" }), "needs_you");
  assertEquals(agentState({ projectStatus: "awaiting_setup", blockedReason: "add your URL" }), "needs_you");
  assertEquals(agentState({ projectStatus: "awaiting_setup" }), "setting_up");
  assertEquals(agentState({ projectStatus: "on_hold" }), "paused");
  assertEquals(agentState({ projectStatus: "completed" }), "done");
  assertEquals(agentState({ projectStatus: "pending" }), "working");
});

Deno.test("sort: agents that need the client come first, ties keep order", () => {
  const items = [{ n: "a", s: "working" }, { n: "b", s: "needs_you" }, { n: "c", s: "working" }, { n: "d", s: "done" }];
  const out = sortByState(items, (i) => i.s as never).map((i) => i.n);
  assertEquals(out, ["b", "a", "c", "d"]);
});

Deno.test("summary: reads as a sentence for every mix", () => {
  assertEquals(summaryLine([]), "");
  assertEquals(summaryLine(["working", "working", "working"]), "All 3 agents are working.");
  assertEquals(summaryLine(["working"]), "Your agent is working.");
  assertEquals(summaryLine(["needs_you", "working", "working"]), "1 agent needs you. 2 are working.");
  assertEquals(summaryLine(["needs_you", "needs_you", "working"]), "2 agents need you. 1 is working.");
  assertEquals(summaryLine(["needs_you"]), "1 agent needs you.");
  assertEquals(summaryLine(["setting_up", "setting_up"]), "Your agents are being set up.");
  assertEquals(summaryLine(["working", "setting_up", "paused"]), "1 of 3 agents are working. 2 not running yet.");
  assertEquals(summaryLine(["paused", "done"]), "2 agents, none running right now.");
});
