import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

/** Shown across the portal while outreach is held because the mailbox rejects its password. */
export function MailboxPausedBanner({ clientAccountId, onFix }: { clientAccountId: string; onFix: () => void }) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    supabase.from("client_oauth_tokens").select("token_metadata")
      .eq("client_id", clientAccountId).eq("platform", "smtp").maybeSingle()
      .then(({ data }) => setPaused(!!(data?.token_metadata as Record<string, unknown> | null)?.paused_at));
  }, [clientAccountId]);

  if (!paused) return null;
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm">
      <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
      <p className="flex-1 min-w-[220px] text-foreground">
        Your lead outreach is paused because your email provider rejected the saved password. Nothing is lost: queued emails
        will send once you add a new app password and send a test email.
      </p>
      <Button size="sm" onClick={onFix}>Reconnect email</Button>
    </div>
  );
}
