-- client_accounts.posting_preferences was written only by the old Client Access
-- tab (removed in dde770c2) and read by nothing. Channel choice lives in
-- client_channel_plan; the column was the untouched default on every client.
ALTER TABLE public.client_accounts DROP COLUMN IF EXISTS posting_preferences;
