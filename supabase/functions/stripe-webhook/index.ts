import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { jsonResponse, errorResponse } from "../_shared/core/http.ts";
import { serviceClient } from "../_shared/core/supabase.ts";
import { refundInvoice, stripeRequest, tierForPriceId, verifyStripeSignature } from "../_shared/billing/stripe.ts";
import { decideClaim, isDuplicateSubscription } from "../_shared/billing/stripeDedupe.ts";
import { logAlert } from "../_shared/client/alerts.ts";
import { applyBillingDecision } from "../_shared/billing/billingGate.ts";
import { sendPaymentConfirmationEmail, sendPaymentFailedEmail, sendServicesPausedEmail } from "../_shared/billing/billingEmail.ts";
import { isCycleInvoice, periodFromInvoice } from "../_shared/client/cycle.ts";
import { runInBackground } from "../_shared/core/background.ts";

// Stripe -> our DB. Verified by signature (verify_jwt = false in config.toml).
// Every event id is recorded in stripe_events first, so Stripe's retries are
// idempotent; if processing throws, the marker is removed so the retry runs.

type Supabase = ReturnType<typeof serviceClient>;

const SUB_STATUSES = new Set(["incomplete", "trialing", "active", "past_due", "unpaid", "canceled", "paused"]);

function mapSubStatus(s: string): string {
  if (s === "incomplete_expired") return "canceled";
  return SUB_STATUSES.has(s) ? s : "none";
}

const isoFromUnix = (n: unknown) => (typeof n === "number" ? new Date(n * 1000).toISOString() : null);

async function findAccount(supabase: Supabase, opts: { clientId?: string | null; customerId?: string | null }) {
  const cols =
    "id, email, first_name, business_name, status, tier, stripe_subscription_id, subscription_status, payment_failed_at";
  if (opts.clientId) {
    const { data } = await supabase.from("client_accounts").select(cols).eq("id", opts.clientId).maybeSingle();
    if (data) return data;
  }
  if (opts.customerId) {
    const { data } = await supabase.from("client_accounts").select(cols).eq("stripe_customer_id", opts.customerId)
      .maybeSingle();
    if (data) return data;
  }
  return null;
}

/**
 * Stripe does not guarantee delivery order: an older subscription.updated can
 * land after a newer one and would write stale status. Always act on the
 * subscription's current state, falling back to the event payload only if the
 * API call fails.
 */
async function freshSubscription(sub: any) {
  if (!sub?.id) return sub;
  try {
    return await stripeRequest("GET", `/subscriptions/${sub.id}`);
  } catch (e) {
    console.warn("stripe-webhook: could not refetch subscription, using event payload", sub.id, e);
    return sub;
  }
}

function invoiceSubscriptionId(inv: any): string | null {
  const direct = typeof inv.subscription === "string" ? inv.subscription : inv.subscription?.id;
  if (direct) return direct;
  const nested = inv.parent?.subscription_details?.subscription;
  return typeof nested === "string" ? nested : nested?.id ?? null;
}

async function syncSubscription(supabase: Supabase, sub: any) {
  const acct = await findAccount(supabase, {
    clientId: sub.metadata?.client_account_id,
    customerId: typeof sub.customer === "string" ? sub.customer : sub.customer?.id,
  });
  if (!acct) {
    console.warn("stripe-webhook: no client for subscription", sub.id);
    return;
  }

  const status = mapSubStatus(sub.status);

  // A late event for a replaced (older) subscription must not clobber the
  // current one.
  if (
    acct.stripe_subscription_id && acct.stripe_subscription_id !== sub.id &&
    (status === "canceled" || status === "unpaid" || status === "incomplete")
  ) {
    console.log("stripe-webhook: ignoring stale subscription event", sub.id);
    return;
  }

  if (isDuplicateSubscription(acct, { id: sub.id, status })) {
    await resolveDuplicateSubscription(supabase, acct, sub);
    return;
  }

  const item = sub.items?.data?.[0];
  const priceId = item?.price?.id ?? null;
  const tier = tierForPriceId(priceId);
  const periodEnd = sub.current_period_end ?? item?.current_period_end;

  const update: Record<string, unknown> = {
    stripe_subscription_id: sub.id,
    subscription_status: status,
    stripe_price_id: priceId,
    current_period_end: isoFromUnix(periodEnd),
    cancel_at_period_end: !!sub.cancel_at_period_end,
  };
  if (tier) {
    update.tier = tier;
    update.plan_tier = tier;
  }
  if (status === "past_due" || status === "unpaid") {
    if (!acct.payment_failed_at) update.payment_failed_at = new Date().toISOString();
  } else if (status === "active" || status === "trialing") {
    update.payment_failed_at = null;
  }

  const { error } = await supabase.from("client_accounts").update(update).eq("id", acct.id);
  if (error) throw error;

  await enforce(supabase, acct);
}

/**
 * The client paid twice (two checkout sessions both completed). Keep the
 * original subscription; cancel the newer one so it never bills again, refund
 * what it just charged, and alert an admin so nothing is silent.
 */
async function resolveDuplicateSubscription(supabase: Supabase, acct: any, sub: any) {
  console.warn(`stripe-webhook: duplicate subscription ${sub.id} for client ${acct.id}; cancelling + refunding`);

  await stripeRequest("DELETE", `/subscriptions/${sub.id}`).catch((e) => {
    // Already cancelled by an earlier delivery is fine; anything else surfaces below.
    if (!String(e?.message ?? e).includes("resource_missing")) console.error("cancel duplicate failed:", e);
  });

  let refundId: string | null = null;
  let refundError: string | null = null;
  try {
    const invoices = await stripeRequest<{ data: Array<{ id: string }> }>("GET", "/invoices", {
      subscription: sub.id,
      limit: 1,
    });
    const invoiceId = invoices.data[0]?.id;
    if (invoiceId) refundId = await refundInvoice(invoiceId, "duplicate");
  } catch (e) {
    refundError = String((e as Error)?.message ?? e);
  }

  await logAlert(supabase, {
    source: "stripe-webhook",
    alertType: "duplicate_payment",
    severity: refundId ? "high" : "critical",
    title: `Duplicate payment ${refundId ? "refunded" : "NEEDS MANUAL REFUND"}: ${acct.business_name}`,
    message: refundId
      ? `${acct.business_name} paid for a second subscription (${sub.id}). It was cancelled and refunded (${refundId}); the original subscription is unchanged.`
      : `${acct.business_name} paid for a second subscription (${sub.id}). It was cancelled but the refund could not be completed${refundError ? `: ${refundError}` : ""}. Refund it manually in Stripe.`,
    sourceId: acct.id,
    metadata: { duplicate_subscription: sub.id, original_subscription: acct.stripe_subscription_id, refund_id: refundId },
  });
}

/** Apply pause/resume and tell the client when we just paused them. */
async function enforce(supabase: Supabase, acct: { id: string; email: string; first_name: string | null }) {
  const decision = await applyBillingDecision(supabase, acct.id);
  if (decision === "pause") {
    await sendServicesPausedEmail(acct.email, acct.first_name).catch((e) => console.error("paused email failed:", e));
  }
}

function invoiceStatus(inv: any): string | null {
  switch (inv.status) {
    case "paid":
      return "paid";
    case "open":
      return (inv.attempt_count ?? 0) > 0 ? "failed" : "pending";
    case "void":
    case "uncollectible":
      return "void";
    default:
      return null; // draft
  }
}

async function upsertInvoice(supabase: Supabase, inv: any) {
  const status = invoiceStatus(inv);
  if (!status) return null;

  const customerId = typeof inv.customer === "string" ? inv.customer : inv.customer?.id;
  let acct = await findAccount(supabase, { customerId });
  if (!acct && customerId) {
    // Invoice events can beat the customer-id link; the customer's metadata
    // carries our client id.
    const customer = await stripeRequest("GET", `/customers/${customerId}`);
    acct = await findAccount(supabase, { clientId: customer?.metadata?.client_account_id });
    if (acct) {
      await supabase.from("client_accounts").update({ stripe_customer_id: customerId }).eq("id", acct.id)
        .is("stripe_customer_id", null);
    }
  }
  if (!acct) {
    console.warn("stripe-webhook: no client for invoice", inv.id);
    return null;
  }

  const lines = (inv.lines?.data ?? []).map((l: any) => {
    const qty = l.quantity ?? 1;
    const total = (l.amount ?? 0) / 100;
    return { description: l.description ?? "Subscription", quantity: qty, unit_price: total / qty, total };
  });
  const dueUnix = inv.due_date ?? inv.created;
  const paidAt = inv.status_transitions?.paid_at;

  const { error } = await supabase.from("client_invoices").upsert({
    client_account_id: acct.id,
    stripe_invoice_id: inv.id,
    invoice_number: inv.number ?? `STRIPE-${String(inv.id).slice(-10).toUpperCase()}`,
    amount: ((status === "paid" ? inv.amount_paid : inv.amount_due) ?? inv.total ?? 0) / 100,
    currency: (inv.currency ?? "usd").toUpperCase(),
    status,
    due_date: new Date((dueUnix ?? Date.now() / 1000) * 1000).toISOString().slice(0, 10),
    paid_at: isoFromUnix(paidAt),
    stripe_payment_intent_id: typeof inv.payment_intent === "string" ? inv.payment_intent : null,
    description: inv.description ?? lines[0]?.description ?? null,
    line_items: { items: lines },
    hosted_invoice_url: inv.hosted_invoice_url ?? null,
    invoice_pdf_url: inv.invoice_pdf ?? null,
    attempt_count: inv.attempt_count ?? 0,
    next_payment_attempt: isoFromUnix(inv.next_payment_attempt),
  }, { onConflict: "stripe_invoice_id" });
  if (error) throw error;
  return acct;
}

/**
 * A paid first invoice or renewal starts the client's next work cycle (close
 * the last one into a digest, re-plan social + prospecting for the new paid
 * period). Fire-and-forget: planning makes LLM/discovery calls that must not
 * delay or fail the webhook ack, and start-client-cycle is idempotent per
 * (client, period_end) with a daily sweep as the safety net if this is lost.
 * A client still paused for billing is skipped there and caught by the sweep
 * once subscription.updated resumes them.
 */
function startCycleFor(supabase: Supabase, clientId: string, inv: any) {
  if (!isCycleInvoice(inv)) return;
  const period = periodFromInvoice(inv);
  if (!period) {
    console.warn("stripe-webhook: paid invoice without a usable period; sweep will plan it", inv.id);
    return;
  }
  runInBackground(
    supabase.functions.invoke("start-client-cycle", {
      body: {
        client_id: clientId,
        period_start: period.start.toISOString(),
        period_end: period.end.toISOString(),
        stripe_invoice_id: inv.id,
        trigger: "invoice_paid",
      },
    }).then(({ error }) => {
      if (error) console.error("stripe-webhook: start-client-cycle failed:", error);
    }),
  );
}

async function onPaymentFailed(supabase: Supabase, inv: any) {
  const acct = await upsertInvoice(supabase, inv);
  if (!acct) return;
  if (!acct.payment_failed_at) {
    await supabase.from("client_accounts").update({
      payment_failed_at: new Date().toISOString(),
      subscription_status: "past_due",
    }).eq("id", acct.id).in("subscription_status", ["active", "trialing", "past_due"]);
  }
  // Email on the first attempt only (subscription.updated may have stamped
  // payment_failed_at before this event arrived, so key off attempt_count).
  if ((inv.attempt_count ?? 1) <= 1) {
    await sendPaymentFailedEmail(acct.email, acct.first_name).catch((e) => console.error("failed-payment email:", e));
  }
  await enforce(supabase, acct);
}

async function onCheckoutCompleted(supabase: Supabase, session: any) {
  if (session.mode !== "subscription" || !session.subscription) return;
  const clientId = session.client_reference_id ?? session.metadata?.client_account_id;
  const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
  const acct = await findAccount(supabase, { clientId, customerId });
  if (!acct) {
    console.warn("stripe-webhook: checkout with no matching client", session.id);
    return;
  }

  if (customerId) {
    const { error } = await supabase.from("client_accounts").update({ stripe_customer_id: customerId }).eq("id", acct.id);
    if (error) throw error;
  }

  const subId = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
  const sub = await stripeRequest("GET", `/subscriptions/${subId}`);
  await syncSubscription(supabase, sub);

  // Self-serve signup: payment replaces manual approval.
  if (acct.status === "pending") await activatePaidSignup(supabase, acct);
}

/**
 * Same steps an admin triggers in approveSignup(): activate, seed the
 * onboarding workflow, generate projects, send the portal invite.
 */
async function activatePaidSignup(supabase: Supabase, acct: any) {
  const { data: flipped, error } = await supabase
    .from("client_accounts")
    .update({ status: "active" })
    .eq("id", acct.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!flipped) return; // another delivery already activated it

  // Confirmation of the purchase (best-effort; the portal invite below is sent separately).
  await sendPaymentConfirmationEmail(acct.email, acct.first_name, acct.business_name, acct.tier).catch((e) =>
    console.error("payment confirmation email failed:", e));

  const tier = acct.tier;
  const steps: Array<[string, Record<string, unknown>]> = [
    // Projects are not generated here: bootstrap_client_projects creates the
    // three engine projects when onboarding completes.
    ["seed-tier-workflow", { client_id: acct.id, tier }],
  ];
  for (const [fn, body] of steps) {
    const { error: e } = await supabase.functions.invoke(fn, { body });
    if (e) {
      console.error(`stripe-webhook: ${fn} failed for ${acct.id}:`, e);
      await alertActivationGap(supabase, acct, `${fn} failed: ${e.message ?? e}`);
    }
  }

  const { data: invitation, error: invErr } = await supabase
    .from("client_invitations")
    .insert({ client_account_id: acct.id, email: acct.email, first_name: acct.first_name, invited_by: "Stripe checkout" })
    .select("id, token")
    .single();
  if (invErr) {
    // The account is already active, so a webhook retry would skip this whole
    // function. Alert an admin instead of failing silently.
    await alertActivationGap(supabase, acct, `could not create the portal invitation: ${invErr.message}`);
    return;
  }

  const { error: sendErr } = await supabase.functions.invoke("send-client-invite", {
    body: {
      invitationId: invitation.id,
      email: acct.email,
      firstName: acct.first_name || "there",
      businessName: acct.business_name,
      token: invitation.token,
    },
  });
  if (sendErr) {
    console.error("stripe-webhook: send-client-invite failed:", sendErr);
    await alertActivationGap(supabase, acct, `the portal invite email failed: ${sendErr.message ?? sendErr}`);
  }
}

async function alertActivationGap(supabase: Supabase, acct: any, what: string) {
  await logAlert(supabase, {
    source: "stripe-webhook",
    alertType: "paid_signup_incomplete",
    severity: "critical",
    title: `Paid signup needs manual follow-up: ${acct.business_name}`,
    message: `${acct.business_name} paid and was activated, but ${what}. Re-send the invite from the admin panel.`,
    sourceId: acct.id,
  }).catch((e) => console.error("alert failed:", e));
}

async function handleEvent(supabase: Supabase, event: any) {
  const obj = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
      return onCheckoutCompleted(supabase, obj);
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return syncSubscription(supabase, await freshSubscription(obj));
    case "invoice.finalized":
    case "invoice.updated":
    case "invoice.voided":
    case "invoice.marked_uncollectible":
      await upsertInvoice(supabase, obj);
      return;
    case "invoice.paid": {
      const acct = await upsertInvoice(supabase, obj);
      if (acct) {
        // A paid invoice does not by itself mean the subscription is healthy
        // (it could be an older invoice or a $0 one). Sync the subscription's
        // real state: that clears payment_failed_at and resumes only if it is
        // now active.
        const subId = invoiceSubscriptionId(obj);
        if (subId) {
          await syncSubscription(supabase, await freshSubscription({ id: subId }));
        } else {
          await enforce(supabase, acct);
        }
        startCycleFor(supabase, acct.id, obj);
      }
      return;
    }
    case "invoice.payment_failed":
      return onPaymentFailed(supabase, obj);
    default:
      return;
  }
}

serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  // Sandbox and live Stripe each sign with their own endpoint secret. Accept
  // either while both modes are in use (STRIPE_WEBHOOK_SECRET = original,
  // STRIPE_WEBHOOK_SECRET_LIVE = live endpoint); drop the old one to retire sandbox.
  const secrets = [Deno.env.get("STRIPE_WEBHOOK_SECRET"), Deno.env.get("STRIPE_WEBHOOK_SECRET_LIVE")]
    .filter((s): s is string => !!s);
  if (secrets.length === 0) return errorResponse("STRIPE_WEBHOOK_SECRET not configured", 500);

  const raw = await req.text();
  const sig = req.headers.get("stripe-signature");
  let valid = false;
  for (const s of secrets) {
    if (await verifyStripeSignature(raw, sig, s)) { valid = true; break; }
  }
  if (!valid) return errorResponse("Invalid signature", 400);

  const event = JSON.parse(raw);

  // Sandbox and live events must never mix: a sandbox event carrying a real
  // client's id would otherwise rewrite that client's live billing state.
  const secretKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  const keyIsLive = /^(sk|rk)_live_/.test(secretKey);
  if (typeof event.livemode === "boolean" && event.livemode !== keyIsLive) {
    console.warn(`stripe-webhook: ignoring ${event.livemode ? "live" : "test"}-mode event ${event.id}`);
    return jsonResponse({ received: true, ignored: "livemode mismatch" });
  }
  const supabase = serviceClient();

  // Claim the event id. A repeat id is a duplicate (already completed), an
  // in-flight delivery (ask Stripe to retry later), or a claim whose earlier
  // attempt died before finishing (take it over rather than lose the event).
  const { error: claimErr } = await supabase.from("stripe_events").insert({ id: event.id, type: event.type });
  if (claimErr) {
    if (claimErr.code !== "23505") return errorResponse(claimErr, 500);

    const { data: existing } = await supabase
      .from("stripe_events")
      .select("completed_at, processed_at")
      .eq("id", event.id)
      .maybeSingle();
    const decision = decideClaim(existing);
    if (decision === "duplicate") return jsonResponse({ received: true, duplicate: true });
    if (decision === "in_progress") return jsonResponse({ error: "event in progress" }, 409);
    if (decision === "take_over") {
      // Optimistic takeover: only one retry wins the stale claim.
      const { data: won } = await supabase
        .from("stripe_events")
        .update({ processed_at: new Date().toISOString() })
        .eq("id", event.id)
        .is("completed_at", null)
        .eq("processed_at", existing!.processed_at)
        .select("id")
        .maybeSingle();
      if (!won) return jsonResponse({ error: "event in progress" }, 409);
    }
  }

  try {
    await handleEvent(supabase, event);
    await supabase.from("stripe_events").update({ completed_at: new Date().toISOString() }).eq("id", event.id);
    return jsonResponse({ received: true });
  } catch (err) {
    console.error(`stripe-webhook: ${event.type} (${event.id}) failed:`, err);
    await supabase.from("stripe_events").delete().eq("id", event.id); // let Stripe retry
    return errorResponse(err, 500);
  }
});
