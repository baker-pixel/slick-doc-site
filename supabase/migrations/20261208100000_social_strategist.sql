-- Social strategist: what a channel's audience looks like (entered by an admin until a platform API supplies
-- it), and the brief written for each cycle.
--
-- Post for Me does not return follower counts for LinkedIn, Instagram, Facebook or X, so counts are typed in
-- by an admin (source 'manual'). One row per reading; the latest per channel is the current one.
create table if not exists public.client_audience_stats (
  client_account_id uuid not null references public.client_accounts(id) on delete cascade,
  platform text not null check (platform in ('facebook','instagram','linkedin','twitter')),
  followers integer not null check (followers >= 0),
  source text not null default 'manual',
  recorded_at timestamptz not null default now(),
  primary key (client_account_id, platform, recorded_at)
);

alter table public.client_audience_stats enable row level security;

drop policy if exists "Admins manage audience stats" on public.client_audience_stats;
create policy "Admins manage audience stats" on public.client_audience_stats
  for all to authenticated
  using (public.has_role(auth.uid(), 'admin'::app_role))
  with check (public.has_role(auth.uid(), 'admin'::app_role));

-- The cycle's strategy brief: per-channel role, themes, format and test, plus the figures it rests on.
-- Written by build-social-brief; read by fill-scheduled-content when it drafts a post for that channel.
alter table public.client_cycles add column if not exists social_brief jsonb;
