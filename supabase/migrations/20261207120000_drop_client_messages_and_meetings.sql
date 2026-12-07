-- Client messages and meetings are removed from the admin panel and the client portal.
-- Data at removal: client_messages 2 rows (both auto-generated welcome notes), client_meetings 1 row (a
-- kickoff placeholder). Formal requests (client_requests) stay: they now have their own portal tab.
--
-- APPLY ONLY AFTER the frontend and the `admin` edge function that stop reading these tables are deployed;
-- until then the old UI still queries them. Dropping a table also removes its triggers, its realtime
-- publication entry and its RLS policies.
--
-- Not in this file (already applied to the live DB on 2026-12-07): steward_runs / steward_settings (see
-- 20261201100000_drop_steward_tables.sql) and ops_backup_odm_images_20261125.

DROP TABLE IF EXISTS public.client_messages;
DROP TABLE IF EXISTS public.client_meetings;

-- Their activity-feed trigger functions are only used by those tables.
DROP FUNCTION IF EXISTS public.log_message_activity();
DROP FUNCTION IF EXISTS public.log_meeting_activity();

-- Idempotent repeat of what was applied by hand, so a fresh environment ends up the same.
DROP TABLE IF EXISTS public.ops_backup_odm_images_20261125;

-- ── Second batch: unused admin and portal sections removed on the same branch ──────────────────────────
-- Row counts at removal: all 0 (service_agreements, case_studies, before_after_showcases, qa_reports,
-- team_members, client_documents, learning_content; learning_progress was 0 too). Their only readers were
-- the panels deleted in this change. Storage buckets `client-documents` and `service-agreements` are NOT
-- touched: dropping a table does not remove files, and any files in them stay until deleted by hand.
-- Kept on purpose because live code still reads them: pdf_leads (lead capture + leads pipeline),
-- integration_configs (4 run-automation handlers), sop_documents (ai-automation handler).
DROP TABLE IF EXISTS public.learning_progress;
DROP TABLE IF EXISTS public.learning_content;
DROP TABLE IF EXISTS public.client_documents;
DROP TABLE IF EXISTS public.service_agreements;
DROP TABLE IF EXISTS public.case_studies;
DROP TABLE IF EXISTS public.before_after_showcases;
DROP TABLE IF EXISTS public.qa_reports;
DROP TABLE IF EXISTS public.team_members;
