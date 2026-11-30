-- Lead table lockdown, part 2 of 2: drops the four open public policies.
--
-- APPLIED to production on 2026-11-30 through the Supabase MCP (never `db push`). Before applying:
--   * the frontend that calls the RPCs (create_gap_submission, ...) was live (the form, report and
--     dashboard chunks all ship them),
--   * a dry run inside a rolled-back transaction showed the funnel RPCs still work as anon, direct
--     anon select/insert/update are closed, and an admin session still sees the leads.
--   * after applying, the public REST API returns [] for a direct read and an update.
-- Rollback: recreate the four policies below (their original definitions are in this file's
-- comments) and the old frontend works again.
--
-- Original definitions, for rollback:
--   create policy "Anyone can submit gap analysis" on public.gap_analysis_submissions for insert to public with check (true);
--   create policy "Anyone can view completed reports by ID" on public.gap_analysis_submissions for select to public using (status = 'submitted' and completed_at is not null);
--   create policy "Anyone can view their submission by resume token" on public.gap_analysis_submissions for select to public using (resume_token is not null);
--   create policy "Anyone can update their own submission by id" on public.gap_analysis_submissions for update to public using (true);

drop policy if exists "Anyone can submit gap analysis" on public.gap_analysis_submissions;
drop policy if exists "Anyone can view completed reports by ID" on public.gap_analysis_submissions;
drop policy if exists "Anyone can view their submission by resume token" on public.gap_analysis_submissions;
drop policy if exists "Anyone can update their own submission by id" on public.gap_analysis_submissions;
