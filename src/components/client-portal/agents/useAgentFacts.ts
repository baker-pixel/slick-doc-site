import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { AuditRow, CalendarRow, OutreachStats } from "@/lib/agentFacts";

export interface AgentFactsData {
  calendar: CalendarRow[];
  audit: AuditRow | null;
  outreach: OutreachStats | null;
  loaded: boolean;
}

const REFRESH_MS = 60_000;

/**
 * Raw numbers behind each agent card. Every source here is readable by a client under RLS.
 * A source that fails to load stays empty rather than showing a wrong zero: the strip hides
 * itself for that agent (see facts functions in src/lib/agentFacts.ts).
 */
export function useAgentFacts(clientAccountId: string): AgentFactsData {
  const [data, setData] = useState<AgentFactsData>({ calendar: [], audit: null, outreach: null, loaded: false });

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const [cal, aud, out] = await Promise.all([
      supabase
        .from("content_calendar")
        .select("status, published_at, scheduled_for, updated_at")
        .eq("client_account_id", clientAccountId)
        .in("content_type", ["social_post", "linkedin_post"])
        .in("status", ["published", "scheduled", "failed"])
        .or(`status.eq.scheduled,updated_at.gte.${since}`)
        .limit(1000),
      supabase
        .from("seo_audits")
        .select("score, created_at")
        .eq("client_account_id", clientAccountId)
        .eq("status", "complete")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      // deno-lint-ignore no-explicit-any
      (supabase as any).rpc("client_outreach_stats", { p_client_account_id: clientAccountId }),
    ]);
    setData({
      calendar: cal.error ? [] : ((cal.data ?? []) as CalendarRow[]),
      audit: aud.error ? null : ((aud.data as AuditRow | null) ?? null),
      outreach: out.error ? null : (out.data as OutreachStats),
      loaded: true,
    });
  }, [clientAccountId]);

  useEffect(() => {
    load();
    const refresh = () => { if (document.visibilityState === "visible") load(); };
    const poll = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(poll); document.removeEventListener("visibilitychange", refresh); };
  }, [load]);

  return data;
}
