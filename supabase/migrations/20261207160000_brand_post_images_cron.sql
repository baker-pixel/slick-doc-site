-- Resonant only for now (the test client). Widen by dropping client_id from the body.
-- Puts each client's brand (font, colours, logo, headline, button) on their post images.
-- A few posts per run; each post is one model call plus one Chromium render on Vercel
-- (api/render-branded-post). Apply AFTER the Vercel function and the brand-post-images
-- edge function are live, or the first runs just record failed attempts.
do $$ begin perform cron.unschedule('brand-post-images'); exception when others then null; end $$;

select cron.schedule(
  'brand-post-images',
  '3-58/5 * * * *',
  $cmd$
  SELECT net.http_post(
    url := 'https://axbeaqpjyzzmbvyaofbn.supabase.co/functions/v1/brand-post-images',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || public.get_anon_key(),
      'x-internal-secret', (select value from public.internal_secrets where key = 'pipeline_cron')),
    body := '{"client_id":"e5e27e64-7264-4a84-a3f9-a7e4ce0068ba"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $cmd$
);
