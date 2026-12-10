import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { getEdgeErrorMessage, friendlyEdgeMessage } from "@/lib/edge-error";
import type { Audit, WpSite, WpFix, AiVisibilityScore, AiReadinessScore } from "./seoTypes";

/** Latest canonical-engine audit (legacy rows have a shape the view can't render). */
export function useSeoAudit(clientAccountId: string) {
  const [audit, setAudit] = useState<Audit | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const { data } = await supabase
      .from("seo_audits")
      .select("id, created_at, status, score, results")
      .eq("client_account_id", clientAccountId)
      .not("rubric_version", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setAudit(data as Audit | null);
    setLoading(false);
  }, [clientAccountId]);

  useEffect(() => { setLoading(true); reload(); }, [reload]);
  return { audit, loading, reload };
}

const READINESS_COLS =
  "schema_score, llms_txt_score, faq_structure_score, entity_consistency_score, crawlability_score, fact_density_score, total_score, computed_at";

/** Client facts the tab needs (one query) plus the AI-search scores. */
export function useClientSeoContext(clientAccountId: string) {
  const [hasWebsiteUrl, setHasWebsiteUrl] = useState(true);
  const [tier, setTier] = useState<string | null>(null);
  const [aiVisibility, setAiVisibility] = useState<AiVisibilityScore | null>(null);
  const [aiReadiness, setAiReadiness] = useState<AiReadinessScore | null>(null);
  const [loadingAi, setLoadingAi] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoadingAi(true);
    (async () => {
      const { data: client } = await supabase
        .from("client_accounts")
        .select("website_url, tier, submission_id")
        .eq("id", clientAccountId)
        .maybeSingle();
      if (cancelled) return;
      const c = client as { website_url: string | null; tier: string | null; submission_id: string | null } | null;
      setHasWebsiteUrl(!!c?.website_url?.trim());
      setTier(c?.tier ?? null);

      const { data: visibility } = await supabase
        .from("ai_visibility_scores")
        .select("total_score, mention_rate, avg_position, computed_at")
        .eq("client_id", clientAccountId)
        .maybeSingle();
      if (cancelled) return;
      setAiVisibility((visibility as AiVisibilityScore | null) ?? null);

      // seo-audit recomputes readiness every run, keyed by client_id; fall back
      // to the onboarding submission snapshot for clients not re-audited yet.
      let readiness = (await supabase.from("ai_readiness_scores").select(READINESS_COLS)
        .eq("client_id", clientAccountId).maybeSingle()).data;
      if (!readiness && c?.submission_id) {
        readiness = (await supabase.from("ai_readiness_scores").select(READINESS_COLS)
          .eq("submission_id", c.submission_id).maybeSingle()).data;
      }
      if (cancelled) return;
      setAiReadiness((readiness as AiReadinessScore | null) ?? null);
      setLoadingAi(false);
    })();
    return () => { cancelled = true; };
  }, [clientAccountId]);

  return { hasWebsiteUrl, tier, aiVisibility, aiReadiness, loadingAi };
}

async function invokeOrThrow<T = any>(fn: string, body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error || data?.error) {
    const msg = await getEdgeErrorMessage(error, data);
    throw new Error(msg ? friendlyEdgeMessage(msg) : fallback);
  }
  return data as T;
}

/** WordPress connection, fix queue, and every action on them. */
export function useWpSite(clientAccountId: string) {
  const [site, setSite] = useState<WpSite | null | undefined>(undefined);
  const [fixes, setFixes] = useState<WpFix[]>([]);
  const [loading, setLoading] = useState(true);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  // v2 sites upload pages at their next check-in, so a scan is requested, not run on the spot.
  const [scanRequestedAt, setScanRequestedAt] = useState<number | null>(null);
  const autoScanFired = useRef(false);

  // Only the first load shows a spinner; polling reloads are silent so the
  // list doesn't flash back to "Setting up..." every few seconds.
  const hasLoaded = useRef(false);
  const reload = useCallback(async () => {
    if (!hasLoaded.current) setLoading(true);
    const { data: s } = await supabase
      .from("connected_sites")
      .select("id, site_url, status, last_scanned_at, plugin_version, yoast_active, rankmath_active")
      .eq("client_id", clientAccountId)
      .maybeSingle();
    setSite(s as WpSite | null);

    if (s?.id) {
      const { data: wf } = await supabase
        .from("wp_fix_queue")
        .select("id, post_id, media_id, page_title, page_url, field, current_value, suggested_value, status, error_message")
        .eq("site_id", s.id)
        .in("status", ["pending", "failed"])
        .order("created_at", { ascending: false })
        .limit(30);
      setFixes((wf ?? []) as WpFix[]);
    } else {
      setFixes([]);
    }
    hasLoaded.current = true;
    setLoading(false);
  }, [clientAccountId]);

  useEffect(() => { reload(); }, [reload]);

  const scan = useCallback(async () => {
    if (!site?.id) return;
    setScanning(true);
    toast.info("Scanning your site — this may take up to 30 seconds…");
    try {
      const data = await invokeOrThrow("scan-wordpress-site", { site_id: site.id }, "Scan failed");
      if (data?.requested) {
        setScanRequestedAt(Date.now());
        toast.info(data.message ?? "Scan requested. Your site sends its pages at its next check-in.");
        return;
      }
      const issueCount = data.total_issues ?? 0;
      const fixCount = data.fixes_generated ?? 0;
      toast.success(
        fixCount > 0
          ? `Scan complete — ${fixCount} improvement${fixCount !== 1 ? "s" : ""} queued`
          : issueCount > 0
            ? `Scan complete — ${issueCount} issue${issueCount !== 1 ? "s" : ""} found, improvements generating`
            : "Scan complete — no issues found",
      );
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setScanning(false);
    }
  }, [site?.id, reload]);

  // Auto-scan once when a site is connected but has never been scanned. The
  // connect-site fire-and-forget is best-effort only; this is the reliable trigger.
  useEffect(() => {
    if (site?.status === "connected" && !site.last_scanned_at && !scanning && !autoScanFired.current) {
      autoScanFired.current = true;
      scan();
    }
  }, [site?.status, site?.last_scanned_at, scanning, scan]);

  // After a scan request on a v2 site, watch for the result (answers within ~5 minutes).
  useEffect(() => {
    if (!scanRequestedAt) return;
    const t = setInterval(() => {
      if (Date.now() - scanRequestedAt > 15 * 60_000) {
        setScanRequestedAt(null);
        toast.info("Your site hasn't sent its pages yet. It will on its next check-in; you can also try again.");
        return;
      }
      reload();
    }, 20_000);
    return () => clearInterval(t);
  }, [scanRequestedAt, reload]);

  useEffect(() => {
    if (!scanRequestedAt || !site?.last_scanned_at) return;
    if (new Date(site.last_scanned_at).getTime() >= scanRequestedAt - 5_000) {
      setScanRequestedAt(null);
      toast.success("Scan complete. New improvements are listed below.");
    }
  }, [site?.last_scanned_at, scanRequestedAt]);

  // While a connection is pending the plugin checks in from the client's own
  // WordPress admin in another tab; poll so this card notices without a reload.
  useEffect(() => {
    if (site?.status !== "pending") return;
    const t = setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [site?.status, reload]);

  const applyFix = useCallback(async (fix: WpFix) => {
    setApplyingId(fix.id);
    try {
      const data = await invokeOrThrow("approve-wp-fix", { fix_id: fix.id }, "Could not apply fix");
      const where = fix.page_title ?? fix.page_url ?? "your page";
      // v2 sites pick changes up when they next check in (about 5 minutes).
      toast.success(data?.status === "queued"
        ? `Queued for ${where}. Your site picks it up within a few minutes.`
        : `Fix applied to ${where}`);
      setFixes((prev) => prev.filter((f) => f.id !== fix.id));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not apply fix");
    } finally {
      setApplyingId(null);
    }
  }, []);

  const dismissFix = useCallback(async (id: string) => {
    setFixes((prev) => prev.filter((f) => f.id !== id));
    const { error } = await supabase.from("wp_fix_queue").update({ status: "rejected" }).eq("id", id);
    if (error) {
      toast.error("Could not dismiss");
      await reload();
    }
  }, [reload]);

  /** Resolves true when the connection was removed. */
  const disconnect = useCallback(async (): Promise<boolean> => {
    if (!site?.id) return false;
    setDisconnecting(true);
    try {
      const data = await invokeOrThrow("disconnect-site", { site_id: site.id }, "Could not disconnect");
      const p = data?.plugin as { reached?: boolean; deactivated?: boolean; removed?: boolean } | undefined;
      if (p?.removed) toast.success("Disconnected — the plugin was removed from your WordPress site");
      else if (p?.deactivated) toast.warning("Disconnected and plugin deactivated. Delete “Orange Door SEO” under Plugins to finish removing it.");
      else toast.warning("Disconnected. We couldn't reach your site to remove the plugin — deactivate and delete “Orange Door SEO” under Plugins.");
      await reload();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not disconnect");
      return false;
    } finally {
      setDisconnecting(false);
    }
  }, [site?.id, reload]);

  return { site, fixes, loading, applyingId, scanning, disconnecting, reload, scan, applyFix, dismissFix, disconnect };
}
