-- Admins can change things from "view as client".
-- Five client_* save functions only accepted the client's own portal user: they now use
-- portal_can_view (that client's user, or an admin). wp_fix_queue had no admin policy at all.
do $$
declare
  f record;
  def text;
  fixed text;
begin
  for f in
    select oid, proname from pg_proc
     where pronamespace = 'public'::regnamespace
       and proname in ('client_approve_prospect_outreach', 'client_update_company_context',
                       'client_update_icp', 'client_update_outreach_email', 'client_update_outreach_settings')
  loop
    def := pg_get_functiondef(f.oid);
    fixed := regexp_replace(def,
      'IF NOT EXISTS \(\s*SELECT 1 FROM client_portal_users[^)]*auth\.uid\(\)[^)]*\) THEN',
      'IF NOT public.portal_can_view(p_client_account_id) THEN');
    if fixed = def then
      raise exception 'ownership check not found in %', f.proname;
    end if;
    execute fixed;
  end loop;
end $$;

create policy "Admins manage wp_fix_queue" on public.wp_fix_queue
  for all to authenticated
  using (public.has_role(auth.uid(), 'admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'admin'::public.app_role));
