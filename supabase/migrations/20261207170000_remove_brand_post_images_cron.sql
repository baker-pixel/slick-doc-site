-- The overlay approach (compositing text on a finished photo) looked pasted-on and is gone.
-- Posts are now designed whole by the image model, headline included. Drop the sweep cron that was
-- scheduled for it (already unscheduled live; this records it).
do $$ begin perform cron.unschedule('brand-post-images'); exception when others then null; end $$;
