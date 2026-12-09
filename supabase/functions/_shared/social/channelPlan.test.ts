import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { planDrift } from "./channelPlan.ts";

Deno.test("planDrift: flags a connected plan channel the snapshot never counted", () => {
  const connected = new Set(["facebook", "instagram"]);
  assertEquals(planDrift({ weights: { facebook: 1, instagram: 1 }, connected, snapshotCounts: { facebook: 20 } }), ["instagram"]);
});

Deno.test("planDrift: quiet when counted, unconnected, or not yet snapshotted", () => {
  const connected = new Set(["facebook"]);
  assertEquals(planDrift({ weights: { facebook: 1, instagram: 1 }, connected, snapshotCounts: { facebook: 20 } }), []);
  assertEquals(planDrift({ weights: { facebook: 1 }, connected, snapshotCounts: null }), []);
});
