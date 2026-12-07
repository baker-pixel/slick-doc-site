import { assertEquals, assert } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { allocateCounts } from "./channelPlan.ts";
import { channelBriefLine } from "./socialBrief.ts";
import { channelShares, channelWeights, evidenceLine, fallbackBrief, inventedNumbers, shapeBrief, type ChannelEvidence } from "./strategist.ts";

// Innermetrix's real numbers (8 weeks): LinkedIn is far ahead of the other three.
const INNERMETRIX: ChannelEvidence[] = [
  { platform: "linkedin", posts: 18, avgViews: 159, avgEngagements: 5 },
  { platform: "twitter", posts: 8, avgViews: 8, avgEngagements: 0.1 },
  { platform: "instagram", posts: 14, avgViews: 18, avgEngagements: 1.5 },
  { platform: "facebook", posts: 6, avgViews: 3, avgEngagements: 0 },
];

Deno.test("the strongest channel gets the biggest share, capped, and nobody drops under the floor", () => {
  const s = channelShares(INNERMETRIX);
  assertEquals(Math.round(Object.values(s).reduce((a, b) => a + b, 0) * 1000) / 1000, 1);
  assert(s.linkedin > s.instagram && s.linkedin > s.facebook && s.linkedin > s.twitter);
  assert(s.linkedin <= 0.55 + 1e-9);
  for (const v of Object.values(s)) assert(v >= 0.10 - 1e-9);
});

Deno.test("with no numbers at all the split stays equal", () => {
  const none = INNERMETRIX.map((e) => ({ ...e, posts: 0, avgViews: null }));
  const s = channelShares(none);
  for (const v of Object.values(s)) assertEquals(v, 0.25);
});

Deno.test("a channel with a handful of posts is pulled toward the average, not judged on them", () => {
  const few: ChannelEvidence[] = [
    { platform: "linkedin", posts: 2, avgViews: 400, avgEngagements: null },
    { platform: "facebook", posts: 30, avgViews: 20, avgEngagements: null },
  ];
  const s = channelShares(few);
  // Two lucky posts must not hand LinkedIn the whole cycle.
  assert(s.linkedin < 0.55 + 1e-9);
});

Deno.test("a single channel gets everything", () => {
  assertEquals(channelShares([INNERMETRIX[0]]), { linkedin: 1 });
});

Deno.test("weights turn into post counts that add up and keep every channel", () => {
  const counts = allocateCounts(channelWeights(INNERMETRIX), 12);
  assertEquals(Object.values(counts).reduce((a, b) => a + b, 0), 12);
  for (const v of Object.values(counts)) assert(v >= 1);
  assert(counts.linkedin > counts.facebook);
});

Deno.test("evidence lines only state real figures", () => {
  assertEquals(evidenceLine(INNERMETRIX[0], 56), "LinkedIn: 18 posts in 56 days, about 159 views each.");
  assertEquals(evidenceLine({ ...INNERMETRIX[1], posts: 0, avgViews: null }, 56), "X: no posts with numbers in 56 days.");
});

Deno.test("figures the evidence does not contain are caught, small counts are fine", () => {
  const allowed = "LinkedIn: 18 posts in 56 days, about 159 views each.";
  assertEquals(inventedNumbers("two posts a week, 3 themes", allowed), []);
  assertEquals(inventedNumbers("LinkedIn gets about 159 views", allowed), []);
  assertEquals(inventedNumbers("expect 40% more reach", allowed), ["40%"]);
  assertEquals(inventedNumbers("about 2,500 views", allowed), ["2,500"]);
});

Deno.test("a model brief with an invented figure or a missing channel is rejected", () => {
  const ok = { summary: "Most posts go to LinkedIn.", platforms: { linkedin: { role: "Main channel.", themes: ["Team dynamics"], format: "Short text post." } } };
  assertEquals(shapeBrief(ok, ["linkedin"], "").problems, []);
  const bad = { summary: "We expect 40% growth.", platforms: ok.platforms };
  assert(shapeBrief(bad, ["linkedin"], "").problems[0].includes("40%"));
  assert(shapeBrief(ok, ["linkedin", "facebook"], "").problems.some((p) => p.includes("facebook")));
});

Deno.test("the fallback brief names a main channel and says only what the numbers say", () => {
  const fb = fallbackBrief({
    businessName: "X", services: ["Assessments"], audience: "", pillars: [{ name: "Team dynamics", description: "" }], evidence: INNERMETRIX,
    windowDays: 56, shares: channelShares(INNERMETRIX), learned: [],
  });
  assert(fb.byPlatform.linkedin.role.startsWith("Main channel"));
  assert(fb.byPlatform.facebook.role.startsWith("Supporting"));
  assertEquals(fb.byPlatform.linkedin.themes, ["Team dynamics"]);
});
Deno.test("a shadow brief never reaches a caption; a live one carries the channel's job, not the review's bet", () => {
  const brief = {
    version: 1 as const, generated_at: "2026-12-08T00:00:00Z", live: false, summary: "",
    platforms: [{ platform: "linkedin", share: 0.55, posts: 7, role: "Main channel.", themes: ["Team dynamics", "Debrief practice"], format: "Short text post.", evidence: "" }],
    bets: [{ change: "Open LinkedIn posts with a question", evidence: "x" }],
    basis: { window_days: 56, quota: 12, counts: {}, weights: {} },
  };
  assertEquals(channelBriefLine(brief, "linkedin"), "");
  const live = channelBriefLine({ ...brief, live: true }, "linkedin");
  assert(live.includes("Main channel.") && live.includes("Team dynamics"));
  // The bet already shaped the pillars through `learned`; repeating it here would apply it twice.
  assert(!live.includes("question"));
  assertEquals(channelBriefLine({ ...brief, live: true }, "facebook"), "");
});

Deno.test("themes that are no longer pillars (regenerated mid-cycle) are dropped from the caption line", () => {
  const brief = {
    version: 1 as const, generated_at: "2026-12-08T00:00:00Z", live: true, summary: "",
    platforms: [{ platform: "linkedin", share: 0.55, posts: 7, role: "Main channel.", themes: ["Team dynamics", "Debrief practice"], format: "Short text post.", evidence: "" }],
    bets: [], basis: { window_days: 56, quota: 12, counts: {}, weights: {} },
  };
  const line = channelBriefLine(brief, "linkedin", ["Team dynamics and trust", "Hiring"]);
  assert(line.includes("Team dynamics") && !line.includes("Debrief practice"));
  assert(!channelBriefLine(brief, "linkedin", ["Hiring"]).includes("Themes this cycle"));
});
