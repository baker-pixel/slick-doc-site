// Minimal Stripe REST client (fetch, no SDK) + webhook signature check.
// The secret key lives only in the STRIPE_SECRET_KEY Supabase secret.

const STRIPE_API = "https://api.stripe.com/v1";

export type PlanTier = "foundation" | "growth" | "transformation";

const PLAN_TIERS: PlanTier[] = ["foundation", "growth", "transformation"];

// Price IDs come only from STRIPE_PRICE_<TIER> secrets. There is deliberately no
// hardcoded fallback: a default would be a sandbox ID, and a missing secret must
// fail loudly rather than quietly charge (or fail to charge) against the wrong mode.
function configuredPriceId(tier: PlanTier): string | null {
  return Deno.env.get(`STRIPE_PRICE_${tier.toUpperCase()}`) || null;
}

export function priceIdForTier(tier: PlanTier): string {
  const id = configuredPriceId(tier);
  if (!id) throw new Error(`STRIPE_PRICE_${tier.toUpperCase()} is not configured`);
  return id;
}

export function tierForPriceId(priceId: string | null | undefined): PlanTier | null {
  if (!priceId) return null;
  return PLAN_TIERS.find((tier) => configuredPriceId(tier) === priceId) ?? null;
}

/** Stripe's form encoding: nested objects as a[b], arrays as a[0]. */
function encodeForm(params: Record<string, unknown>, prefix = "", out = new URLSearchParams()): URLSearchParams {
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === "object") encodeForm(item as Record<string, unknown>, `${key}[${i}]`, out);
        else out.append(`${key}[${i}]`, String(item));
      });
    } else if (typeof v === "object") {
      encodeForm(v as Record<string, unknown>, key, out);
    } else {
      out.append(key, String(v));
    }
  }
  return out;
}

export async function stripeRequest<T = any>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  params: Record<string, unknown> = {},
  opts: { idempotencyKey?: string } = {},
): Promise<T> {
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) throw new Error("STRIPE_SECRET_KEY not configured");

  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  let url = `${STRIPE_API}${path}`;
  let body: string | undefined;
  const form = encodeForm(params);
  if (method === "GET") {
    if (form.toString()) url += `?${form}`;
  } else {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = form.toString();
  }

  const res = await fetch(url, { method, headers, body });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`Stripe ${res.status}: ${json?.error?.message ?? JSON.stringify(json)}`);
  }
  return json as T;
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verifies a Stripe-Signature header (t=...,v1=...) against the raw body.
 * Rejects stale timestamps to blunt replays.
 */
export async function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!header) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const timestamp = parts.find(([k]) => k === "t")?.[1];
  const signatures = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!timestamp || signatures.length === 0) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > toleranceSeconds) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`)));
  return signatures.some((s) => timingSafeEqual(s, expected));
}

/**
 * Refunds whatever paid a Stripe invoice. The payment reference lives in
 * different places across Stripe API versions (invoice.payment_intent,
 * invoice.charge, or the invoice_payments list), so try each. Returns the
 * refund id, or null when there was nothing to refund / no payment found.
 */
export async function refundInvoice(invoiceId: string, reason = "duplicate"): Promise<string | null> {
  const inv = await stripeRequest<any>("GET", `/invoices/${invoiceId}`);
  if (!inv.amount_paid || inv.amount_paid <= 0) return null;

  let paymentIntent: string | null = typeof inv.payment_intent === "string" ? inv.payment_intent : null;
  const charge: string | null = typeof inv.charge === "string" ? inv.charge : null;

  if (!paymentIntent && !charge) {
    const payments = await stripeRequest<any>("GET", "/invoice_payments", { invoice: invoiceId, limit: 5 })
      .catch(() => null);
    const paid = payments?.data?.find((p: any) => p.status === "paid") ?? payments?.data?.[0];
    const pi = paid?.payment?.payment_intent;
    paymentIntent = typeof pi === "string" ? pi : null;
  }
  if (!paymentIntent && !charge) return null;

  const refund = await stripeRequest<{ id: string }>(
    "POST",
    "/refunds",
    { ...(paymentIntent ? { payment_intent: paymentIntent } : { charge }), reason },
    { idempotencyKey: `refund-${invoiceId}` },
  );
  return refund.id;
}
