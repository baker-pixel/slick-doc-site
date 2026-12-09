-- One row per AI Post Composer generation (text or image), counted against the
-- client's plan allowance for the current billing period
-- (tierPolicy().social.composer). Rows are written by generate-social-content
-- with the service role; a failed generation deletes its own row.

CREATE TABLE IF NOT EXISTS public.composer_usage (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_account_id  UUID NOT NULL REFERENCES public.client_accounts(id) ON DELETE CASCADE,
  kind               TEXT NOT NULL CHECK (kind IN ('text', 'image')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- RLS on with no policies: only the service role (edge functions) can read or write.
ALTER TABLE public.composer_usage ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_composer_usage_client_kind_time
  ON public.composer_usage (client_account_id, kind, created_at DESC);
