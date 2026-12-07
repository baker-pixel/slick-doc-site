-- Applied live 2026-12-07 as three steps; recorded here so the repo matches the database.
-- 1. The unused buckets client-documents and service-agreements were empty; they were deleted through the
--    Storage API (storage tables refuse direct deletes), so only their policies are dropped in SQL.
drop policy if exists "Admins can manage all agreement files" on storage.objects;
drop policy if exists "Admins can manage all client documents" on storage.objects;
drop policy if exists "Clients can view their agreement files" on storage.objects;
drop policy if exists "Clients can view their documents" on storage.objects;
-- 2. One-off backup taken before the 2026-11-24 regeneration; no dependents, no references in the app.
drop table if exists public.ops_backup_regen_20261124;
