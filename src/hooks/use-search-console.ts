import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";

export type SearchMetrics = { clicks: number; impressions: number; ctr: number; position: number };
export type SearchReport =
  | { state: "not_connected" | "needs_reconnect" | "no_site" }
  | {
      state: "active";
      site: string;
      email: string | null;
      range: { startDate: string; endDate: string };
      current: SearchMetrics;
      previous: SearchMetrics;
      daily: ({ day: string } & SearchMetrics)[];
      top_queries: ({ name: string } & SearchMetrics)[];
      top_pages: ({ name: string } & SearchMetrics)[];
    };
type Status = { connected: boolean; needs_reconnect: boolean; email: string | null };

const RETURN_MESSAGES: Record<string, { title: string; description: string; destructive?: boolean }> = {
  connected: { title: "Search Console connected", description: "Now choose which website to report on." },
  denied: { title: "Connection cancelled", description: "No access was granted to your Google account.", destructive: true },
  scope: { title: "Search Console permission needed", description: "Please tick the Search Console permission when connecting.", destructive: true },
  error: { title: "Couldn't connect Search Console", description: "Something went wrong. Please try again.", destructive: true },
};

/** The client's Search Console connection and report (google-search-console edge function). */
export function useSearchConsole(clientAccountId: string, days: number) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState<Status | null>(null);
  const [report, setReport] = useState<SearchReport | null>(null);
  const [sites, setSites] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const call = useCallback(async <T,>(action: string, extra: Record<string, unknown> = {}): Promise<T> => {
    const { data, error: err } = await supabase.functions.invoke("google-search-console", {
      body: { action, client_account_id: clientAccountId, ...extra },
    });
    if (err || data?.error) throw new Error(data?.error || err?.message || "Request failed");
    return data as T;
  }, [clientAccountId]);

  const load = useCallback(async () => {
    setError(false);
    try {
      const s = await call<Status>("status");
      setStatus(s);
      if (!s.connected || s.needs_reconnect) { setReport(null); return; }
      const r = await call<SearchReport>("report", { days });
      setReport(r);
      if (r.state === "needs_reconnect") setStatus({ ...s, needs_reconnect: true });
      if (r.state === "no_site") setSites((await call<{ sites: string[] }>("sites")).sites);
    } catch (e) {
      console.error("Search Console load failed:", e);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [call, days]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  // Returning from Google's consent screen: ?gsc=connected|denied|scope|error
  useEffect(() => {
    const result = searchParams.get("gsc");
    if (!result) return;
    const msg = RETURN_MESSAGES[result];
    if (msg) toast({ title: msg.title, description: msg.description, variant: msg.destructive ? "destructive" : undefined });
    const next = new URLSearchParams(searchParams);
    next.delete("gsc");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const fail = (title: string, e: unknown) =>
    toast({ title, description: e instanceof Error ? e.message : "Try again.", variant: "destructive" });

  const connect = async () => {
    setBusy(true);
    try {
      const { url } = await call<{ url: string }>("start", { return_origin: window.location.origin });
      window.location.href = url;
    } catch (e) { fail("Couldn't start Google sign-in", e); setBusy(false); }
  };

  const choose = async (site: string) => {
    setBusy(true);
    try {
      await call("select_site", { site_url: site });
      setSites(null);
      setLoading(true);
      await load();
    } catch (e) { fail("Couldn't select that site", e); } finally { setBusy(false); }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      await call("disconnect");
      setReport(null); setSites(null); setStatus({ connected: false, needs_reconnect: false, email: null });
      toast({ title: "Search Console disconnected" });
    } catch (e) { fail("Couldn't disconnect", e); } finally { setBusy(false); }
  };

  const active = report?.state === "active" ? report : null;
  return { status, report, active, sites, loading, busy, error, connect, choose, disconnect, refresh: load };
}
