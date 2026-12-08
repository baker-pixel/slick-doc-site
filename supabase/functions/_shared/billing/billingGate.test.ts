import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { billingDecision, type BillingAccount } from "./billingGate.ts";

const DAY = 86400000;
const now = new Date("2026-12-20T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * DAY).toISOString();
const acct = (o: Partial<BillingAccount>): BillingAccount => ({
  status: "active", subscription_status: "past_due", payment_failed_at: ago(1), paused_for_billing: false, ...o,
});

Deno.test("past_due stays active through day 9", () => {
  assertEquals(billingDecision(acct({ payment_failed_at: ago(9) }), now), "none");
});
Deno.test("past_due is paused after 10 days", () => {
  assertEquals(billingDecision(acct({ payment_failed_at: ago(10.01) }), now), "pause");
});
Deno.test("unpaid follows the same 10-day window", () => {
  assertEquals(billingDecision(acct({ subscription_status: "unpaid", payment_failed_at: ago(3) }), now), "none");
  assertEquals(billingDecision(acct({ subscription_status: "unpaid", payment_failed_at: ago(11) }), now), "pause");
});
Deno.test("paid account paused for billing resumes", () => {
  assertEquals(billingDecision(acct({ status: "paused", paused_for_billing: true, subscription_status: "active", payment_failed_at: null }), now), "resume");
});
Deno.test("manual admin pause is never auto-resumed", () => {
  assertEquals(billingDecision(acct({ status: "paused", paused_for_billing: false, subscription_status: "active", payment_failed_at: null }), now), "none");
});
