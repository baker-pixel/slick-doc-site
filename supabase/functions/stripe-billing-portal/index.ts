import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/core/http.ts";
import { serviceClient } from "../_shared/core/supabase.ts";
import { checkClientOrAdminAuth } from "../_shared/core/auth.ts";
import { isMissingCustomerError, portalOrigin } from "../_shared/billing/stripeCheckout.ts";
import { stripeRequest } from "../_shared/billing/stripe.ts";

// Returns a Stripe Customer Portal URL: update cards, switch plan, cancel,
// download invoices.
serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const { client_account_id, origin, password } = await req.json();
    if (!client_account_id) return errorResponse("client_account_id is required", 400);

    const supabase = serviceClient();
    const auth = await checkClientOrAdminAuth(req, supabase, client_account_id, password);
    if (!auth.authorized) return errorResponse("Unauthorized", 401);

    const { data: acct, error } = await supabase
      .from("client_accounts")
      .select("stripe_customer_id")
      .eq("id", client_account_id)
      .maybeSingle();
    if (error) throw error;
    if (!acct?.stripe_customer_id) return errorResponse("No billing profile yet. Subscribe first.", 400);

    const portalConfig = Deno.env.get("STRIPE_PORTAL_CONFIG");
    if (!portalConfig) throw new Error("STRIPE_PORTAL_CONFIG is not configured");

    let session: { url: string };
    try {
      session = await stripeRequest<{ url: string }>("POST", "/billing_portal/sessions", {
        customer: acct.stripe_customer_id,
        // Portal config (cards, invoices, cancel at period end, plan switch).
        configuration: portalConfig,
        return_url: `${portalOrigin(origin)}/portal?tab=invoices`,
      });
    } catch (e) {
      if (!isMissingCustomerError(e)) throw e;
      // The stored customer belongs to the other Stripe mode (sandbox vs live).
      console.warn(`stripe-billing-portal: customer ${acct.stripe_customer_id} not found for ${client_account_id}`);
      return errorResponse(
        "Your billing profile is being moved to our live payment system. Please contact support to update billing.",
        400,
      );
    }
    return jsonResponse({ url: session.url });
  } catch (err) {
    console.error("stripe-billing-portal failed:", err);
    return errorResponse(err);
  }
});
