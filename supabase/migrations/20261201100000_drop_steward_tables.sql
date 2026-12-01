-- The steward agents were removed (replaced by the cycle review). These two
-- tables only held their settings and run log (0 and 7 rows). CASCADE drops the
-- foreign keys that agent_memory / agent_proposals / agent_requests held on
-- steward_runs; those tables stay because clientContext.ts still reads them.
DROP TABLE IF EXISTS public.steward_settings;
DROP TABLE IF EXISTS public.steward_runs CASCADE;
