-- Google Search Console connection per client. Same rules as google_analytics_connections:
-- encrypted tokens, RLS on with no policies, so only edge functions (service role) can touch it.
CREATE TABLE IF NOT EXISTS public.google_search_console_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL UNIQUE REFERENCES public.client_accounts(id) ON DELETE CASCADE,
  google_email text,
  refresh_token_enc text NOT NULL,
  access_token_enc text,
  expires_at timestamptz,
  scopes text,
  site_url text,           -- 'https://example.com/' or 'sc-domain:example.com'
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'needs_reconnect')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.google_search_console_connections ENABLE ROW LEVEL SECURITY;
-- Intentionally no policies: service role only.
