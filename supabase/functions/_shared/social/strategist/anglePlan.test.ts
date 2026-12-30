import { assertEquals, assert } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import {
  acceptAngles, angleFrame, angleSimilarity, frameCounts, rejectAngle, takeAngle, 
  type PlannedAngle,
} from "./anglePlan.ts";

// Innermetrix's real Nov 12-20 topics: three of them share one sentence frame.
const HISTORY = [
  "transforming feedback resistance into growth",
  "transforming silence into productive dialogue",
  "transforming team conflict into collaboration",
  "comparing peer versus expert debriefs",
  "impact of result presentation order on client insights",
];

Deno.test("the same sentence frame is caught even when no other word is shared", () => {
  assertEquals(angleFrame("transforming feedback resistance into growth"), angleFrame("Transform silence into productive dialogue"));
  assert(angleSimilarity("transforming feedback resistance into growth", "transforming silence into productive dialogue") < 0.5);
  assertEquals(frameCounts(HISTORY).get("transform|into"), 3);
});

Deno.test("a worn-out frame is rejected, a different shape on the same subject is not", () => {
  const frames = frameCounts(HISTORY);
  assert(rejectAngle("transforming a rushed debrief into a plan", HISTORY, [], frames));
  assertEquals(rejectAngle("why the debrief call matters more than the report", HISTORY, [], frames), null);
});

Deno.test("an angle that rewords an earlier topic is rejected", () => {
  assert(rejectAngle("how the order you present results changes client insights", HISTORY, [], new Map()));
  assert(rejectAngle("peer debrief versus expert debrief compared", HISTORY, [], new Map()));
});

Deno.test("angles in one plan cannot repeat each other or share a frame", () => {
  const raw = [
    { angle: "the first question to ask before any DISC debrief", hook: "h", pillar: "Skills", stage: "awareness" },
    { angle: "ask the first question before any DISC debrief", hook: "h" }, // near-duplicate of the first
    { angle: "turning vague goals into a measurable coaching plan", hook: "h", pillar: "Skills", stage: "decision" },
    { angle: "turning stalled sessions into a measurable follow up", hook: "h" }, // same frame as the third
    { angle: "what a coach should never promise after a values assessment", hook: "h", pillar: "nonsense", stage: "consideration" },
  ];
  const got = acceptAngles(raw, 5, HISTORY, ["Skills", "Community"]);
  assertEquals(got.map((a) => a.angle), [
    "the first question to ask before any DISC debrief",
    "turning vague goals into a measurable coaching plan",
    "what a coach should never promise after a values assessment",
  ]);
  assertEquals(got[0].pillar, "Skills");
  assertEquals(got[2].pillar, undefined); // unknown pillar is dropped, not trusted
  assertEquals(got[2].stage, "consideration");
});

Deno.test("never returns more than asked and ignores junk", () => {
  assertEquals(acceptAngles("nope", 3, [], []), []);
  assertEquals(acceptAngles([{ angle: "x" }, null, { angle: 5 }], 3, [], []), []);
  const many = [
    "why the debrief call matters more than the report",
    "three questions to ask before sending any assessment link",
    "what a quiet participant is really telling you",
    "when to say no to a rushed leadership workshop",
    "pricing a coaching package without discounting yourself",
    "reading a team report in the first five minutes",
  ].map((angle) => ({ angle }));
  assertEquals(acceptAngles(many, 2, [], []).length, 2);
});

Deno.test("takeAngle prefers the slot's pillar and consumes what it hands out", () => {
  const pool: PlannedAngle[] = [
    { angle: "a", hook: "", pillar: "Skills" },
    { angle: "b", hook: "", pillar: "Community" },
    { angle: "c", hook: "" },
  ];
  assertEquals(takeAngle(pool, "Community")?.angle, "b");
  assertEquals(takeAngle(pool, "Nothing")?.angle, "a");
  assertEquals(takeAngle(pool)?.angle, "c");
  assertEquals(takeAngle(pool), null);
});
