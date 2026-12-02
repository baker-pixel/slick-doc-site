-- Google Analytics is the single source of website traffic. The WordPress plugin's own visit
-- counting is retired: stop the jobs that roll up / purge / snapshot it, and switch it off on
-- every connected site (the plugin turns its footer script off on its next sync) and for new ones.
--
-- site_events / site_traffic_daily are left in place on purpose (historical data, nothing writes
-- to them any more). Drop them in a later migration once you are sure you don't want the history.
-- The weekly recap (send-weekly-recap) now writes website_visits from Google, replacing
-- snapshot_weekly_traffic().

do $$
declare j text;
begin
  foreach j in array array['rollup-site-traffic', 'purge-site-events', 'snapshot-weekly-traffic'] loop
    begin
      perform cron.unschedule(j);
    exception when others then null;
    end;
  end loop;
end $$;

alter table public.connected_sites alter column tracking_enabled set default false;
update public.connected_sites set tracking_enabled = false where tracking_enabled;
