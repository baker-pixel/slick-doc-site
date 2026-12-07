-- cycle_metrics: a goal's current value now comes from the cycle window for the registry metrics
-- (seo_score, posts, leads), falling back to the latest outcome_metrics row for anything else. Before this a
-- goal on posts or leads had no outcome_metrics row and silently showed nothing in the portal.
-- Everything else in the function is unchanged.
create or replace function public.cycle_metrics(p_client_account_id uuid, p_cycle_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  cur client_cycles;
  prev client_cycles;
  cur_end timestamptz;
  prev_end timestamptz;
  cur_win jsonb;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.portal_can_view(p_client_account_id)) then
    raise exception 'Unauthorized';
  end if;

  select * into cur from client_cycles
   where client_account_id = p_client_account_id
     and (p_cycle_id is null or id = p_cycle_id)
   order by (status = 'closed') desc, cycle_no desc
   limit 1;
  if not found then return null; end if;

  select * into prev from client_cycles
   where client_account_id = p_client_account_id and cycle_no < cur.cycle_no
   order by cycle_no desc limit 1;

  cur_end := least(coalesce(cur.closed_at, cur.period_end), cur.period_end, now());
  prev_end := least(coalesce(prev.closed_at, prev.period_end), prev.period_end, now());

  cur_win := public.cycle_window_metrics(p_client_account_id, cur.period_start, cur_end);

  return jsonb_build_object(
    'cycle', jsonb_build_object(
      'id', cur.id, 'cycle_no', cur.cycle_no, 'status', cur.status,
      'start', cur.period_start, 'end', cur_end, 'period_end_nominal', cur.period_end
    ),
    'current', cur_win,
    'previous', case when prev.id is null then null else
      jsonb_build_object('cycle_no', prev.cycle_no, 'metrics', public.cycle_window_metrics(p_client_account_id, prev.period_start, prev_end))
    end,
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'engine', g.engine, 'objective', g.objective, 'metric', g.metric,
        'baseline', g.baseline_value, 'target', g.target_value, 'due', g.due_date,
        'current', coalesce(
          -- the goal metric registry (_shared/client/goalMetrics.ts) reads these straight from the cycle window,
          -- so a goal always shows the same number the cycle card above it does
          case g.metric
            when 'seo_score' then (cur_win -> 'seo' ->> 'score_end')::numeric
            when 'posts' then (cur_win -> 'social' ->> 'published')::numeric
            when 'leads' then (cur_win -> 'outreach' ->> 'leads')::numeric
          end,
          (
          select o.value from outcome_metrics o
           where o.client_account_id = g.client_account_id and o.source = g.engine and o.metric = g.metric
             and o.captured_at < cur_end
           order by o.captured_at desc limit 1
          )
        )
      ) order by g.created_at)
      from client_goals g
      where g.client_account_id = p_client_account_id and g.status = 'active'
    ), '[]'::jsonb)
  );
end
$$;

revoke all on function public.cycle_metrics(uuid, uuid) from public, anon;
grant execute on function public.cycle_metrics(uuid, uuid) to authenticated, service_role;
