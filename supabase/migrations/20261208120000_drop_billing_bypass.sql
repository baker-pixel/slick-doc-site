-- Complimentary access now runs through Stripe 100%-off coupons, so the
-- billing_bypass* columns are dead: no deployed function or frontend code reads
-- them (verified 2026-12-08), and the guard trigger no longer needs to protect them.
CREATE OR REPLACE FUNCTION public.guard_client_account_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'admin') THEN
    IF NEW.tier                   IS DISTINCT FROM OLD.tier
    OR NEW.plan_tier              IS DISTINCT FROM OLD.plan_tier
    OR NEW.status                 IS DISTINCT FROM OLD.status
    OR NEW.subscription_status    IS DISTINCT FROM OLD.subscription_status
    OR NEW.paused_for_billing     IS DISTINCT FROM OLD.paused_for_billing
    OR NEW.payment_failed_at      IS DISTINCT FROM OLD.payment_failed_at
    OR NEW.cancel_at_period_end   IS DISTINCT FROM OLD.cancel_at_period_end
    OR NEW.current_period_end     IS DISTINCT FROM OLD.current_period_end
    OR NEW.stripe_customer_id     IS DISTINCT FROM OLD.stripe_customer_id
    OR NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id
    OR NEW.stripe_price_id        IS DISTINCT FROM OLD.stripe_price_id
    THEN
      RAISE EXCEPTION 'Plan, status and billing fields can only be changed by an admin or by the billing system'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE public.client_accounts
  DROP COLUMN IF EXISTS billing_bypass,
  DROP COLUMN IF EXISTS billing_bypass_reason,
  DROP COLUMN IF EXISTS billing_bypass_until,
  DROP COLUMN IF EXISTS billing_bypass_at;
