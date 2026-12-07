-- The cycle's strategy brief: per-channel role, themes and format, the social bets the cycle review proposed, and
-- the figures the split rests on. Written by build-social-brief (and the social_brief step of start-client-cycle),
-- read by fill-scheduled-content only when the brief is live (the cycle review's setting for the client).
alter table public.client_cycles add column if not exists social_brief jsonb;
