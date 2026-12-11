-- Admins could read connected_sites but not the tables that hang off it, so the
-- admin view of a client's SEO tab showed "All caught up!" while fixes existed.
-- Read-only: clients keep their own policies, writes stay with the service role.
CREATE POLICY "Admins view wp_fix_queue"
  ON public.wp_fix_queue FOR SELECT TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "Admins view scan_results"
  ON public.scan_results FOR SELECT TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));

CREATE POLICY "Admins view site_changes"
  ON public.site_changes FOR SELECT TO authenticated
  USING (has_role(auth.uid(), 'admin'::app_role));
