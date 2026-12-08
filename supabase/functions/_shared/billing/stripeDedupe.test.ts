import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { decideClaim, isDuplicateSubscription } from "./stripeDedupe.ts";

Deno.test("a second paid subscription on a past_due/unpaid account is a duplicate", () => {
  for (const status of ["active", "past_due", "unpaid"]) {
    assertEquals(
      isDuplicateSubscription({ stripe_subscription_id: "sub_1", subscription_status: status }, { id: "sub_2", status: "active" }),
      true,
      status,
    );
  }
});
Deno.test("the same subscription, or an account with none, is not a duplicate", () => {
  assertEquals(isDuplicateSubscription({ stripe_subscription_id: "sub_1", subscription_status: "active" }, { id: "sub_1", status: "active" }), false);
  assertEquals(isDuplicateSubscription({ stripe_subscription_id: null, subscription_status: "none" }, { id: "sub_2", status: "active" }), false);
  assertEquals(isDuplicateSubscription({ stripe_subscription_id: "sub_1", subscription_status: "canceled" }, { id: "sub_2", status: "active" }), false);
});
Deno.test("decideClaim: completed, fresh and stale claims", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  assertEquals(decideClaim(null, now), "process");
  assertEquals(decideClaim({ completed_at: "x", processed_at: "2026-12-20T11:00:00Z" }, now), "duplicate");
  assertEquals(decideClaim({ completed_at: null, processed_at: "2026-12-20T11:59:00Z" }, now), "in_progress");
  assertEquals(decideClaim({ completed_at: null, processed_at: "2026-12-20T11:00:00Z" }, now), "take_over");
});
