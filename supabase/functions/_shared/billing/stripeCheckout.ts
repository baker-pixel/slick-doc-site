// Shared by the signup function (anonymous, new account) and
// stripe-create-checkout (signed-in client or admin).
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { type PlanTier, priceIdForTier, stripeRequest } from "./stripe.ts";

export const VALID_TIERS: PlanTier[] = ["foundation", "growth", "transformation"];

const MARKETING_ORIGIN = "https://orangedoormarketing.com";
const PORTAL_ORIGIN = "https://client.orangedoormarketing.com";

/** Redirect targets are built server-side from our own origins (or localhost for dev). */
function trustedOrigin(candidate: string | null | undefined, fallback: string): string {
  if (!candidate) return fallback;
  try {
    const u = new URL(candidate);
    const ok = u.hostname === "localhost" || u.hostname === "127.0.0.1" ||
      u.hostname === "orangedoormarketing.com" || u.hostname.endsWith(".orangedoormarketing.com");
    return ok ? u.origin : fallback;
  } catch {
    return fallback;
  }
}

export function portalOrigin(candidate?: string | null): string {
  return trustedOrigin(candidate, Deno.env.get("CLIENT_PORTAL_URL") || PORTAL_ORIGIN);
}

export interface CheckoutAccount {
  id: string;
  email: string;
  business_name: string;
  first_name?: string | null;
  last_name?: string | null;
  stripe_customer_id: string | null;
  subscription_status?: string | null;
}

/** True for Stripe's "no such customer" error (e.g. an ID from the other mode, sandbox vs live). */
export function isMissingCustomerError(e: unknown): boolean {
  return /No such customer/i.test(String((e as Error)?.message ?? e));
}

export async function ensureStripeCustomer(supabase: SupabaseClient, acct: CheckoutAccount): Promise<string> {
  if (acct.stripe_customer_id) {
    // A stored ID can belong to the other Stripe mode (sandbox vs live) or a
    // deleted customer. Callers only get here for accounts with no active
    // subscription, so recreating the customer is safe; otherwise checkout
    // would fail with "No such customer" forever.
    try {
      const existing = await stripeRequest<{ id: string; deleted?: boolean }>("GET", `/customers/${acct.stripe_customer_id}`);
      if (!existing.deleted) return acct.stripe_customer_id;
    } catch (e) {
      if (!isMissingCustomerError(e)) throw e;
    }
    console.warn(`stripe: customer ${acct.stripe_customer_id} not found for ${acct.id}; creating a new one`);
  }

  const name = [acct.first_name, acct.last_name].filter(Boolean).join(" ") || undefined;
  const customer = await stripeRequest<{ id: string }>(
    "POST",
    "/customers",
    {
      email: acct.email,
      name: acct.business_name,
      description: name,
      metadata: { client_account_id: acct.id },
    },
    { idempotencyKey: `customer-${acct.id}` },
  );

  const { error } = await supabase.from("client_accounts").update({ stripe_customer_id: customer.id }).eq("id", acct.id);
  if (error) throw error;
  return customer.id;
}

export async function createCheckoutSession(
  supabase: SupabaseClient,
  acct: CheckoutAccount,
  tier: PlanTier,
  flow: "signup" | "portal",
  originHint?: string | null,
): Promise<string> {
  if (acct.subscription_status === "active" || acct.subscription_status === "trialing") {
    throw new Error("This account already has an active subscription. Use Manage billing to change plans.");
  }

  const customerId = await ensureStripeCustomer(supabase, acct);

  // Our DB can lag Stripe (webhook not landed yet), so ask Stripe directly:
  // never open a second checkout for a customer who already has a live plan.
  const subs = await stripeRequest<{ data: Array<{ status: string }> }>("GET", "/subscriptions", {
    customer: customerId,
    status: "all",
    limit: 10,
  });
  if (subs.data.some((s) => ["active", "trialing", "past_due", "unpaid"].includes(s.status))) {
    throw new Error("This account already has a subscription. Use Manage billing to update it.");
  }

  // Only one payable checkout may exist per customer: expire any still-open
  // session so two tabs / a double click can't both be paid.
  const open = await stripeRequest<{ data: Array<{ id: string }> }>("GET", "/checkout/sessions", {
    customer: customerId,
    status: "open",
    limit: 10,
  });
  await Promise.all(
    open.data.map((s) =>
      stripeRequest("POST", `/checkout/sessions/${s.id}/expire`).catch((e) =>
        console.warn("could not expire open checkout session", s.id, e)
      )
    ),
  );

  const base = flow === "signup"
    ? trustedOrigin(originHint, Deno.env.get("MARKETING_SITE_URL") || MARKETING_ORIGIN)
    : portalOrigin(originHint);
  const successUrl = flow === "signup"
    ? `${base}/signup?checkout=success`
    : `${base}/portal?tab=invoices&checkout=success`;
  const cancelUrl = flow === "signup"
    ? `${base}/signup?checkout=cancelled`
    : `${base}/portal?tab=invoices&checkout=cancelled`;

  const session = await stripeRequest<{ url: string }>("POST", "/checkout/sessions", {
    mode: "subscription",
    customer: customerId,
    client_reference_id: acct.id,
    line_items: [{ price: priceIdForTier(tier), quantity: 1 }],
    allow_promotion_codes: true,
    // A 100%-off promotion code makes the total $0: don't ask for a card then. Paid checkouts still collect one.
    payment_method_collection: "if_required",
    success_url: successUrl,
    cancel_url: cancelUrl,
    metadata: { client_account_id: acct.id, tier },
    subscription_data: { metadata: { client_account_id: acct.id, tier } },
  });
  if (!session.url) throw new Error("Stripe did not return a checkout URL");
  return session.url;
}
