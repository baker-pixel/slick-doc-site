import { assertEquals, assertThrows } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { priceIdForTier, tierForPriceId } from "./stripe.ts";

const KEYS = ["STRIPE_PRICE_FOUNDATION", "STRIPE_PRICE_GROWTH", "STRIPE_PRICE_TRANSFORMATION"];
const clear = () => KEYS.forEach((k) => Deno.env.delete(k));

Deno.test("price ids come only from env; a missing one throws instead of falling back to sandbox", () => {
  clear();
  assertThrows(() => priceIdForTier("growth"), Error, "STRIPE_PRICE_GROWTH is not configured");
  Deno.env.set("STRIPE_PRICE_GROWTH", "price_live_growth");
  assertEquals(priceIdForTier("growth"), "price_live_growth");
  clear();
});
Deno.test("tierForPriceId maps configured ids and returns null for unknown (e.g. sandbox) ids", () => {
  clear();
  Deno.env.set("STRIPE_PRICE_FOUNDATION", "price_live_f");
  assertEquals(tierForPriceId("price_live_f"), "foundation");
  assertEquals(tierForPriceId("price_1UNwYnHaqELPL5HRoGaZGZvO"), null);
  assertEquals(tierForPriceId(null), null);
  clear();
});
