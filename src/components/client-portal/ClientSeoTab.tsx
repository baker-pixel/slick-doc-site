import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Search, RefreshCw } from "lucide-react";
import { ConnectSitePanel } from "@/components/admin/content/ConnectSitePanel";
import { PluginUpdateNotice } from "@/components/client-portal/PluginUpdateNotice";
import { WpChangeHistory } from "@/components/client-portal/WpChangeHistory";
import { pluginNeedsUpdate } from "@/lib/pluginVersion";
import { loadAppliedFixes, type AppliedFix } from "@/lib/seoAppliedFixes";
import { SeoScoreCard } from "@/components/admin/shared/SeoScoreCard";
import { useSeoAudit, useClientSeoContext, useWpSite } from "./seo/useSeoData";
import { groupFindings, prioritize, workingWell } from "./seo/seoTypes";
import { ScoreOverview } from "./seo/ScoreOverview";
import { NextSteps } from "./seo/NextSteps";
import { SiteImprovements } from "./seo/SiteImprovements";
import { AiSearchCard } from "./seo/AiSearchCard";
import { WpConnectionCard } from "./seo/WpConnectionCard";

interface Props {
  clientAccountId: string;
}

/**
 * Client SEO page. Reads top to bottom as: connection, how am I doing, what should I do
 * next, one-click fixes, AI search, then the plugin activity. The WordPress
 * connection sits at the very top because it gates the one-click fixes.
 */
export function ClientSeoTab({ clientAccountId }: Props) {
  const { audit, loading: loadingAudit, reload: reloadAudit } = useSeoAudit(clientAccountId);
  const ctx = useClientSeoContext(clientAccountId);
  const wp = useWpSite(clientAccountId);

  const result = audit?.results;
  const inconclusive = audit?.status === "inconclusive" || result?.status === "inconclusive";
  const steps = useMemo(() => prioritize(groupFindings(result?.findings)), [result]);
  const working = useMemo(() => workingWell(result), [result]);

  // Fixes applied since this audit ran. The audit is a snapshot, so they stay listed until the next one.
  const [applied, setApplied] = useState<AppliedFix[]>([]);
  const auditCreatedAt = audit?.created_at;
  useEffect(() => {
    if (!auditCreatedAt) { setApplied([]); return; }
    let cancelled = false;
    loadAppliedFixes(clientAccountId, auditCreatedAt).then((a) => { if (!cancelled) setApplied(a); });
    return () => { cancelled = true; };
  }, [clientAccountId, auditCreatedAt]);

  const site = wp.site;
  const siteActive = site && site.status !== "disconnected";
  const canFix = site?.status === "connected" || site?.status === "unreachable";

  return (
    <TooltipProvider delayDuration={200}>
      <div className="space-y-6 p-4 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold flex items-center gap-2">
              <Search className="h-6 w-6 text-primary" />
              SEO Health
            </h2>
            <p className="text-muted-foreground text-sm mt-1">
              How visible your website is on Google — and what we can improve
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => { reloadAudit(); wp.reload(); }}>
            <RefreshCw className="h-4 w-4 mr-1" /> Refresh
          </Button>
        </div>

        {/* WordPress connection first: it decides whether fixes can be applied in one click. */}
        {site !== undefined && !siteActive && (
          <ConnectSitePanel clientId={clientAccountId} mode="client" onSiteConnected={() => wp.reload()} />
        )}
        {siteActive && site && (
          <section className="space-y-4">
            {/* Older plugins keep working but can't report visitors; ask the owner to update. */}
            {(site.status === "connected" || site.status === "unreachable") && pluginNeedsUpdate(site.plugin_version) && (
              <PluginUpdateNotice currentVersion={site.plugin_version} />
            )}
            <WpConnectionCard
              site={site}
              scanning={wp.scanning}
              disconnecting={wp.disconnecting}
              onScan={wp.scan}
              onDisconnect={wp.disconnect}
            />
          </section>
        )}

        <ScoreOverview audit={audit} loading={loadingAudit} hasWebsiteUrl={ctx.hasWebsiteUrl} />

        {canFix && (
          <SiteImprovements
            fixes={wp.fixes}
            loading={wp.loading}
            scanning={wp.scanning}
            unreachable={site?.status === "unreachable"}
            applyingId={wp.applyingId}
            onScan={wp.scan}
            onApply={wp.applyFix}
            onDismiss={wp.dismissFix}
          />
        )}

        <NextSteps steps={steps} working={working} hasAudit={!!audit && !inconclusive} canApply={site?.status === "connected"} applied={applied} />

        <AiSearchCard
          loading={ctx.loadingAi}
          tier={ctx.tier}
          visibility={ctx.aiVisibility}
          readiness={ctx.aiReadiness}
        />

        {site?.status === "connected" && (
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">WordPress activity</h3>
            <WpChangeHistory siteId={site.id} />
            <SeoScoreCard siteId={site.id} />
          </section>
        )}
      </div>
    </TooltipProvider>
  );
}
