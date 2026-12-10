import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Plug, CheckCircle2, Loader2, AlertTriangle, RefreshCw, XCircle } from "lucide-react";
import type { WpSite } from "./seoTypes";

interface Props {
  site: WpSite;
  scanning: boolean;
  disconnecting: boolean;
  onScan: () => void;
  onDisconnect: () => Promise<boolean>;
}

const TONE: Record<string, { bg: string; icon: string }> = {
  connected: { bg: "bg-emerald-500/15", icon: "text-emerald-600 dark:text-emerald-400" },
  pending: { bg: "bg-amber-500/15", icon: "text-amber-600 dark:text-amber-400" },
  unreachable: { bg: "bg-destructive/15", icon: "text-destructive" },
};

export function WpConnectionCard({ site, scanning, disconnecting, onScan, onDisconnect }: Props) {
  const [confirming, setConfirming] = useState(false);
  const tone = TONE[site.status] ?? { bg: "bg-muted", icon: "text-muted-foreground" };

  return (
    <Card>
      <CardContent className="pt-5 pb-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-start gap-3">
            <div className={`mt-0.5 rounded-full p-1.5 shrink-0 ${tone.bg}`}>
              <Plug className={`h-4 w-4 ${tone.icon}`} />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold">WordPress Plugin</span>
                {site.status === "connected" && (
                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-transparent text-xs">
                    <CheckCircle2 className="h-3 w-3 mr-1" /> Connected
                  </Badge>
                )}
                {site.status === "pending" && (
                  <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400 border-transparent text-xs">
                    <Loader2 className="h-3 w-3 mr-1 animate-spin" /> Waiting for plugin…
                  </Badge>
                )}
                {site.status === "unreachable" && (
                  <Badge variant="destructive" className="text-xs">
                    <AlertTriangle className="h-3 w-3 mr-1" /> Unreachable
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground font-mono break-all">{site.site_url}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                {site.plugin_version && <span>Plugin v{site.plugin_version}</span>}
                {(site.yoast_active || site.rankmath_active) && (
                  <span>{site.yoast_active ? "Yoast SEO" : "RankMath"} detected</span>
                )}
                {site.last_scanned_at && <span>Last scanned {new Date(site.last_scanned_at).toLocaleDateString()}</span>}
                {!site.last_scanned_at && site.status === "connected" && <span>Not yet scanned</span>}
              </div>
              {site.status === "pending" && (
                <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
                  Activate the plugin in your WordPress admin to complete the connection.
                </p>
              )}
              {site.status === "unreachable" && (
                <div className="mt-1 space-y-1.5">
                  <p className="text-xs text-destructive">
                    Your site isn't responding. Check the plugin is active and your domain is reachable.
                    If you reinstalled the plugin or restored your site, open Settings → Orange Door in
                    WordPress and click Re-sync Connection.
                  </p>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onScan} disabled={scanning}>
                    {scanning ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <RefreshCw className="h-3 w-3 mr-1" />}
                    Check again
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Disconnect / reset a stuck pending connection */}
          <div className="shrink-0">
            {confirming ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {site.status === "pending" ? "Start over?" : "Remove connection?"}
                </span>
                <Button
                  size="sm" variant="destructive" className="h-7 text-xs" disabled={disconnecting}
                  onClick={async () => { if (await onDisconnect()) setConfirming(false); }}
                >
                  {disconnecting ? <Loader2 className="h-3 w-3 animate-spin" /> : "Yes, disconnect"}
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                size="sm" variant="ghost"
                className="h-7 text-xs text-muted-foreground hover:text-destructive"
                onClick={() => setConfirming(true)}
              >
                <XCircle className="h-3.5 w-3.5 mr-1" />
                {site.status === "pending" ? "Reset" : "Disconnect"}
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
