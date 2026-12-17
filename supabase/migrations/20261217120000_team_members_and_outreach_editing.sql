-- Two features from the Marcus Levi Group meeting:
--   1. Several portal users under one client, one of them designated primary.
--   2. Clients can edit AI-drafted outreach emails + their send times, and
--      optionally hold new sequences for review before anything is sent.

-- ============================================================================
-- 1. Primary / secondary portal users
-- ============================================================================
-- client_portal_users already allows many users per client (user_id is UNIQUE,
-- client_account_id is not). All that is missing is a primary marker.
ALTER TABLE public.client_portal_users
  ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false;

-- Existing clients: their earliest user becomes the primary.
UPDATE public.client_portal_users cpu
   SET is_primary = true
 WHERE cpu.id IN (
   SELECT DISTINCT ON (client_account_id) id
     FROM public.client_portal_users
    ORDER BY client_account_id, created_at ASC, id ASC
 );

-- At most one primary per client.
CREATE UNIQUE INDEX IF NOT EXISTS client_portal_users_one_primary
  ON public.client_portal_users (client_account_id)
  WHERE is_primary;

-- The "update own record" policy exists so last_login_at can be stamped. Without
-- this, a secondary could promote themselves by updating is_primary.
CREATE OR REPLACE FUNCTION public.client_portal_users_lock_identity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND (NEW.user_id IS DISTINCT FROM OLD.user_id
          OR NEW.client_account_id IS DISTINCT FROM OLD.client_account_id
          OR NEW.is_primary IS DISTINCT FROM OLD.is_primary)
     AND NOT public.has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'user_id, client_account_id and is_primary cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

-- Called by accept-invitation after linking a user: the first person on an
-- account becomes primary, everyone after is secondary. No-op if a primary exists.
CREATE OR REPLACE FUNCTION public.claim_primary_if_none(p_client_account_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE client_portal_users
     SET is_primary = true
   WHERE user_id = p_user_id
     AND client_account_id = p_client_account_id
     AND NOT EXISTS (
       SELECT 1 FROM client_portal_users o
        WHERE o.client_account_id = p_client_account_id AND o.is_primary
     );
  RETURN FOUND;
EXCEPTION WHEN unique_violation THEN
  RETURN false; -- a concurrent accept claimed it first
END;
$$;

-- Hand the primary role to another user of the same client, atomically.
CREATE OR REPLACE FUNCTION public.set_primary_portal_user(p_client_account_id uuid, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM client_portal_users
     WHERE user_id = p_user_id AND client_account_id = p_client_account_id
  ) THEN
    RAISE EXCEPTION 'User is not on this account';
  END IF;
  UPDATE client_portal_users SET is_primary = false
   WHERE client_account_id = p_client_account_id AND is_primary AND user_id <> p_user_id;
  UPDATE client_portal_users SET is_primary = true
   WHERE client_account_id = p_client_account_id AND user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_primary_if_none(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_primary_portal_user(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_primary_if_none(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_primary_portal_user(uuid, uuid) TO service_role;

-- ============================================================================
-- 2. Editable outreach emails + optional review-first hold
-- ============================================================================
-- hold_until: while in the future the sender skips the row (status stays
-- 'pending' so every existing cancel path keeps working). Approving clears it;
-- otherwise the email goes out on its own when the deadline passes, so a client
-- who is travelling never stalls the pipeline.
ALTER TABLE public.email_queue
  ADD COLUMN IF NOT EXISTS hold_until timestamptz,
  ADD COLUMN IF NOT EXISTS edited_by_client boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS edited_at timestamptz;

-- outreach_settings used to be replaced wholesale by whatever the card sent,
-- which would erase review_mode / auto_approve. Merge instead.
CREATE OR REPLACE FUNCTION public.client_update_outreach_settings(
  p_client_account_id UUID,
  p_settings           JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM client_portal_users
     WHERE user_id = auth.uid() AND client_account_id = p_client_account_id
  ) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_settings ? 'review_mode' AND (p_settings->>'review_mode') NOT IN ('automatic', 'review_first') THEN
    RAISE EXCEPTION 'Invalid review_mode';
  END IF;

  UPDATE client_accounts
     SET outreach_settings = COALESCE(outreach_settings, '{}'::jsonb) || p_settings,
         updated_at        = now()
   WHERE id = p_client_account_id;
END;
$$;

-- The list the portal reads gains id + edit/hold state.
DROP FUNCTION IF EXISTS public.client_get_prospect_emails(uuid, uuid);
CREATE FUNCTION public.client_get_prospect_emails(p_client_account_id uuid, p_prospect_id uuid)
RETURNS TABLE(
  drip_step integer, subject text, html_content text, status text,
  scheduled_for timestamptz, sent_at timestamptz,
  id uuid, edited_by_client boolean, hold_until timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.portal_can_view(p_client_account_id) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM prospects WHERE prospects.id = p_prospect_id AND client_id = p_client_account_id) THEN
    RAISE EXCEPTION 'Prospect not found';
  END IF;

  RETURN QUERY
  SELECT (eq.metadata->>'drip_step')::INT, eq.subject, eq.html_content, eq.status,
         eq.scheduled_for, eq.sent_at, eq.id, eq.edited_by_client, eq.hold_until
    FROM email_queue eq
   WHERE eq.metadata->>'prospect_id' = p_prospect_id::TEXT
     AND eq.metadata->>'client_id' = p_client_account_id::TEXT
   ORDER BY eq.scheduled_for ASC;
END;
$$;
REVOKE ALL ON FUNCTION public.client_get_prospect_emails(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_get_prospect_emails(uuid, uuid) TO authenticated, service_role;

-- Edit one unsent outreach email. Writes need real membership (admins viewing as
-- a client are read-only).
CREATE OR REPLACE FUNCTION public.client_update_outreach_email(
  p_client_account_id uuid,
  p_email_id uuid,
  p_subject text,
  p_html text,
  p_scheduled_for timestamptz DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row email_queue%ROWTYPE;
  v_new_time timestamptz;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM client_portal_users WHERE user_id = auth.uid() AND client_account_id = p_client_account_id
  ) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_row FROM email_queue
   WHERE id = p_email_id
     AND metadata->>'client_id' = p_client_account_id::text
     AND metadata->>'source' = 'run-prospect-drip'
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Email not found'; END IF;
  IF v_row.status <> 'pending' THEN RAISE EXCEPTION 'This email has already been sent or cancelled'; END IF;

  IF coalesce(btrim(p_subject), '') = '' OR length(p_subject) > 300 THEN
    RAISE EXCEPTION 'Subject is required (max 300 characters)';
  END IF;
  IF coalesce(btrim(p_html), '') = '' OR length(p_html) > 100000 THEN
    RAISE EXCEPTION 'Email body is required';
  END IF;
  IF p_html ~* '<\s*(script|iframe|object|embed|form)\b' OR p_html ~* '\son[a-z]+\s*=' OR p_html ~* 'javascript:' THEN
    RAISE EXCEPTION 'Email body contains content that is not allowed';
  END IF;

  v_new_time := coalesce(p_scheduled_for, v_row.scheduled_for);
  IF p_scheduled_for IS NOT NULL AND p_scheduled_for IS DISTINCT FROM v_row.scheduled_for THEN
    IF p_scheduled_for < now() + interval '5 minutes' THEN
      RAISE EXCEPTION 'Pick a send time at least a few minutes from now';
    END IF;
    IF p_scheduled_for > now() + interval '90 days' THEN
      RAISE EXCEPTION 'Send time is too far in the future';
    END IF;
  END IF;

  -- Steps must stay in order for a lead.
  IF EXISTS (
    SELECT 1 FROM email_queue o
     WHERE o.metadata->>'prospect_id' = v_row.metadata->>'prospect_id'
       AND o.metadata->>'client_id' = v_row.metadata->>'client_id'
       AND o.id <> v_row.id AND o.status IN ('pending', 'sent')
       AND ((o.metadata->>'drip_step')::int < (v_row.metadata->>'drip_step')::int AND o.scheduled_for > v_new_time
         OR (o.metadata->>'drip_step')::int > (v_row.metadata->>'drip_step')::int AND o.scheduled_for < v_new_time)
  ) THEN
    RAISE EXCEPTION 'Emails must stay in order: a later step cannot go out before an earlier one';
  END IF;

  UPDATE email_queue
     SET subject = btrim(p_subject), html_content = p_html, scheduled_for = v_new_time,
         edited_by_client = true, edited_at = now()
   WHERE id = v_row.id AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'This email has already been sent or cancelled'; END IF;
END;
$$;

-- Approve a lead's held sequence now instead of waiting for the deadline.
CREATE OR REPLACE FUNCTION public.client_approve_prospect_outreach(p_client_account_id uuid, p_prospect_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_n integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM client_portal_users WHERE user_id = auth.uid() AND client_account_id = p_client_account_id
  ) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  UPDATE email_queue SET hold_until = NULL
   WHERE metadata->>'prospect_id' = p_prospect_id::text
     AND metadata->>'client_id' = p_client_account_id::text
     AND status = 'pending' AND hold_until IS NOT NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.client_update_outreach_email(uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.client_approve_prospect_outreach(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.client_update_outreach_email(uuid, uuid, text, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.client_approve_prospect_outreach(uuid, uuid) TO authenticated;
