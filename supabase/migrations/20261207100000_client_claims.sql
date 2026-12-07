-- Client knowledge, step 1: versioned claims with provenance, and an atomic context_profile patch.
--
-- Why: what we know about a client lives in one untyped JSON blob (client_accounts.context_profile)
-- that ~8 writers read, merge in memory and write back whole (concurrent writers silently lose each
-- other's changes), and the cycle review's "learned" lines are plain strings with no evidence.
-- A claim is one statement about a client with where it came from, how sure we are, when it was true
-- and what replaced it. Nothing is deleted: a claim is superseded or expired, so the history of what we
-- believed (and why) survives every cycle.
--
-- Additive only. context_profile keeps working; nothing reads client_claims until a caller opts in.
-- Writes go through record_client_claim (service role), never straight into the table.

create table public.client_claims (
  id uuid primary key default gen_random_uuid(),
  client_account_id uuid not null references public.client_accounts(id) on delete cascade,
  -- fact: true of the business | learning: inferred from outcomes | preference: how the client wants
  -- things done | rule: a standing instruction ("Never use exclamation marks")
  kind text not null check (kind in ('fact', 'learning', 'preference', 'rule')),
  -- what it is about, namespaced: 'service:roof-repair', 'voice', 'channel:linkedin', 'audience'
  subject text not null check (length(btrim(subject)) > 0),
  predicate text not null check (length(btrim(predicate)) > 0),
  value text not null check (length(btrim(value)) > 0 and length(value) <= 600),
  -- same wording up to case and whitespace counts as the same claim
  value_key text generated always as (lower(regexp_replace(btrim(value), '\s+', ' ', 'g'))) stored,
  data jsonb not null default '{}'::jsonb,
  source_type text not null check (source_type in ('website', 'owner', 'client_feedback', 'cycle_review', 'metric', 'agent')),
  -- page url, content id, cycle bet id, ... whatever lets a person check the claim
  source_ref text,
  -- the words that support it (required for website claims, enforced by the caller and by the check below)
  quote text,
  confidence text not null default 'medium' check (confidence in ('low', 'medium', 'high')),
  evidence_count integer not null default 1 check (evidence_count >= 1),
  -- proposed: waiting for a person | active: in use | rejected: a person said no
  -- superseded: replaced by a newer claim | expired: not reconfirmed for too long
  status text not null default 'active' check (status in ('proposed', 'active', 'rejected', 'superseded', 'expired')),
  first_cycle_no integer,
  last_confirmed_cycle integer,
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  superseded_by uuid references public.client_claims(id) on delete set null,
  created_at timestamptz not null default now(),
  created_by text not null default 'system',
  -- a website claim without its supporting words is the "fake fact" this table exists to prevent
  constraint client_claims_website_needs_quote check (source_type <> 'website' or (quote is not null and length(btrim(quote)) > 0)),
  constraint client_claims_closed_has_end check (status not in ('superseded', 'expired', 'rejected') or valid_to is not null)
);

create index client_claims_active on public.client_claims (client_account_id, kind, subject, predicate)
  where status in ('proposed', 'active');
create index client_claims_lookup on public.client_claims (client_account_id, kind, subject, predicate, value_key);
create index client_claims_history on public.client_claims (client_account_id, created_at desc);

alter table public.client_claims enable row level security;
create policy "Admins manage client_claims" on public.client_claims for all
  using (has_role((select auth.uid()), 'admin'::app_role)) with check (has_role((select auth.uid()), 'admin'::app_role));
-- A client can see the facts, preferences and rules we currently hold about them (the "what we know about
-- you" view). Learnings (our own inferences, with the model's evidence in `data`), history and rejected rows
-- stay internal. Edits go through an edge function on the service role.
create policy "Clients read their current claims" on public.client_claims for select
  using (status in ('proposed', 'active') and kind <> 'learning'
    and client_account_id in (select client_account_id from public.client_portal_users where user_id = (select auth.uid())));

-- Record one claim, atomically. The client row is locked first so two writers for the same client queue up.
--   * an active claim with the same kind/subject/predicate/value is CONFIRMED: evidence goes up (once per
--     cycle), the last-confirmed cycle moves, confidence can only rise;
--   * otherwise a new claim is inserted, and p_replaces (if given) is closed as superseded by it.
-- Returns {outcome: 'confirmed'|'created', id, replaced}.
create or replace function public.record_client_claim(
  p_client uuid, p_kind text, p_subject text, p_predicate text, p_value text,
  p_source_type text, p_source_ref text default null, p_quote text default null,
  p_confidence text default 'medium', p_cycle_no integer default null,
  p_status text default 'active', p_replaces uuid default null,
  p_data jsonb default '{}'::jsonb, p_created_by text default 'system'
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  existing public.client_claims%rowtype;
  new_id uuid;
  key text := lower(regexp_replace(btrim(p_value), '\s+', ' ', 'g'));
  rank constant jsonb := '{"low":1,"medium":2,"high":3}';
begin
  perform 1 from public.client_accounts where id = p_client for update;
  if not found then raise exception 'client not found: %', p_client; end if;

  select * into existing from public.client_claims
   where client_account_id = p_client and kind = p_kind and subject = p_subject and predicate = p_predicate
     and value_key = key and status in ('proposed', 'active')
   order by created_at desc limit 1;

  if found then
    -- Evidence counts distinct cycles: a resumed or forced rollover repeating the same cycle must not
    -- turn one event into "2+ pieces of evidence".
    update public.client_claims set
      evidence_count = evidence_count + case when p_cycle_no is not null and last_confirmed_cycle is not null and p_cycle_no <= last_confirmed_cycle then 0 else 1 end,
      last_confirmed_cycle = greatest(coalesce(p_cycle_no, last_confirmed_cycle), last_confirmed_cycle),
      confidence = case when (rank ->> p_confidence)::int > (rank ->> confidence)::int then p_confidence else confidence end,
      -- a person confirming something we only proposed makes it active
      status = case when existing.status = 'proposed' and p_status = 'active' then 'active' else existing.status end
    where id = existing.id;
    return jsonb_build_object('outcome', 'confirmed', 'id', existing.id, 'replaced', null);
  end if;

  insert into public.client_claims (
    client_account_id, kind, subject, predicate, value, data, source_type, source_ref, quote,
    confidence, status, first_cycle_no, last_confirmed_cycle, created_by
  ) values (
    p_client, p_kind, p_subject, p_predicate, btrim(p_value), coalesce(p_data, '{}'::jsonb), p_source_type, p_source_ref, p_quote,
    p_confidence, p_status, p_cycle_no, p_cycle_no, p_created_by
  ) returning id into new_id;

  if p_replaces is not null then
    update public.client_claims set status = 'superseded', valid_to = now(), superseded_by = new_id
     where id = p_replaces and client_account_id = p_client and status in ('proposed', 'active');
  end if;
  return jsonb_build_object('outcome', 'created', 'id', new_id, 'replaced', p_replaces);
end $$;

-- Close one claim without a successor (a person rejected it, or it no longer applies).
create or replace function public.close_client_claim(p_client uuid, p_claim uuid, p_status text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare n integer;
begin
  if p_status not in ('rejected', 'superseded', 'expired') then raise exception 'bad status %', p_status; end if;
  update public.client_claims set status = p_status, valid_to = now()
   where id = p_claim and client_account_id = p_client and status in ('proposed', 'active');
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Learnings that no cycle has reconfirmed for p_max_age cycles stop being used (kept, marked expired).
create or replace function public.expire_stale_claims(p_client uuid, p_current_cycle integer, p_max_age integer default 3)
returns integer
language plpgsql security definer set search_path = public
as $$
declare n integer;
begin
  update public.client_claims set status = 'expired', valid_to = now()
   where client_account_id = p_client and kind = 'learning' and status = 'active'
     and coalesce(last_confirmed_cycle, first_cycle_no) is not null
     and coalesce(last_confirmed_cycle, first_cycle_no) <= p_current_cycle - greatest(p_max_age, 1);
  get diagnostics n = row_count;
  return n;
end $$;

-- The safe way to change context_profile. One UPDATE merges the given keys into the current value, so a
-- concurrent writer of a DIFFERENT key is no longer overwritten (read-modify-write in the caller was).
-- Same key written twice: last writer wins, as before. A null value removes the key.
create or replace function public.patch_context_profile(p_client uuid, p_patch jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare result jsonb;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'patch must be a json object'; end if;
  update public.client_accounts
     set context_profile =
           (coalesce(context_profile, '{}'::jsonb)
             || coalesce((select jsonb_object_agg(k, v) from jsonb_each(p_patch) as e(k, v) where v <> 'null'::jsonb), '{}'::jsonb))
           - coalesce(array(select k from jsonb_each(p_patch) as e(k, v) where v = 'null'::jsonb), '{}'::text[])
   where id = p_client
   returning context_profile into result;
  if not found then raise exception 'client not found: %', p_client; end if;
  return result;
end $$;

revoke all on function public.record_client_claim(uuid, text, text, text, text, text, text, text, text, integer, text, uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.close_client_claim(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.expire_stale_claims(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.patch_context_profile(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_client_claim(uuid, text, text, text, text, text, text, text, text, integer, text, uuid, jsonb, text) to service_role;
grant execute on function public.close_client_claim(uuid, uuid, text) to service_role;
grant execute on function public.expire_stale_claims(uuid, integer, integer) to service_role;
grant execute on function public.patch_context_profile(uuid, jsonb) to service_role;
