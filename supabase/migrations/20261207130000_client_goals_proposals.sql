-- Goals, phase 1 (docs/client-progress-redesign.md): goals can be PROPOSED by the system and must be
-- CONFIRMED by an admin before anything reads them as a goal. Additive: the one existing goal (admin-made,
-- active) keeps working and is treated as already confirmed.
--
-- Everything that reads goals today (clientContext.ts, cycleReview.ts) filters status = 'active', so a
-- 'proposed' row is invisible to it. Clients have no read policy on this table at all (admin-only), so
-- proposals are invisible to them too until a later phase adds a client view of confirmed goals.

alter table public.client_goals drop constraint client_goals_status_check;
alter table public.client_goals add constraint client_goals_status_check
  check (status in ('proposed', 'active', 'achieved', 'paused', 'dropped'));

alter table public.client_goals
  add column source text not null default 'admin' check (source in ('admin', 'proposed')),
  -- why this goal and this target, in words an admin can judge
  add column rationale text,
  -- what the proposal was computed from: { baseline, window_days, tier, ... }
  add column evidence jsonb not null default '{}'::jsonb,
  add column confirmed_by text,
  add column confirmed_at timestamptz;

-- Goals that already existed were made by an admin: they are confirmed by definition.
update public.client_goals
   set confirmed_at = created_at, confirmed_by = created_by
 where status = 'active' and confirmed_at is null;

-- One open goal per client and metric. A real unique index backs the insert-or-skip in the edge function
-- (plain INSERT, handling 23505; not an upsert, so a partial index is fine here).
create unique index client_goals_one_open_per_metric
  on public.client_goals (client_account_id, metric)
  where metric is not null and status in ('proposed', 'active');
