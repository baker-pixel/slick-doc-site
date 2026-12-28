import { AlertTriangle, Eye, Loader2, Lock, MapPin, MousePointer, Percent, RefreshCw, Unplug } from "lucide-react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSearchConsole, type SearchReport } from "@/hooks/use-search-console";
import { fmtNum, pctChange } from "@/lib/analyticsInsights";
import { ModernCard, StatCard } from "../PortalUI";

type Gsc = ReturnType<typeof useSearchConsole>;
type Row = Extract<SearchReport, { state: "active" }>["top_queries"][number];

const siteLabel = (site: string) => site.replace(/^sc-domain:/, "").replace(/^https?:\/\//, "").replace(/\/$/, "");
const day = (d: string) => format(new Date(`${d}T12:00:00`), "MMM d");
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

function Table({ title, rows, label }: { title: string; rows: Row[]; label: (name: string) => string }) {
  return (
    <div className="min-w-0">
      <p className="text-sm font-medium text-foreground mb-2">{title}</p>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">No data yet.</p> : (
        <table className="w-full table-fixed text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="text-left font-normal py-1" />
              <th className="w-16 text-right font-normal">Clicks</th>
              <th className="w-16 text-right font-normal">Views</th>
              <th className="w-16 text-right font-normal">Position</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className="border-t border-border/50">
                <td className="truncate py-1.5 pr-2 text-foreground" title={r.name}>{label(r.name)}</td>
                <td className="text-right tabular-nums">{fmtNum(r.clicks)}</td>
                <td className="text-right tabular-nums text-muted-foreground">{fmtNum(r.impressions)}</td>
                <td className="text-right tabular-nums text-muted-foreground">{r.position.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function pagePath(url: string) {
  try { return new URL(url).pathname; } catch { return url; }
}

function Report({ gsc }: { gsc: Gsc }) {
  const r = gsc.active!;
  const confirmDisconnect = () => { if (window.confirm("Disconnect Search Console? You can reconnect any time.")) gsc.disconnect(); };
  return (
    <ModernCard className="p-6 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-foreground">{siteLabel(r.site)}</h3>
          <p className="text-sm text-muted-foreground">Google Search · {day(r.range.startDate)} to {day(r.range.endDate)}</p>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={gsc.refresh} aria-label="Refresh"><RefreshCw className="h-4 w-4" /></Button>
          <Button variant="ghost" size="sm" onClick={confirmDisconnect} disabled={gsc.busy}><Unplug className="h-4 w-4 mr-1" />Disconnect</Button>
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Clicks" value={fmtNum(r.current.clicks)} icon={MousePointer} trend={pctChange(r.current.clicks, r.previous.clicks)} trendLabel="vs previous period" />
        <StatCard label="Times shown" value={fmtNum(r.current.impressions)} icon={Eye} trend={pctChange(r.current.impressions, r.previous.impressions)} trendLabel="vs previous period" />
        <StatCard label="Click-through rate" value={r.current.impressions ? pct(r.current.ctr) : "—"} icon={Percent} />
        {/* No trend arrow: a lower position is better. */}
        <StatCard label="Average position" value={r.current.impressions ? r.current.position.toFixed(1) : "—"} icon={MapPin} />
      </div>
      {r.daily.length > 0 && (
        <div>
          <p className="text-sm font-medium text-foreground mb-2">Clicks per day</p>
          <div style={{ height: 200 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={r.daily.map((d) => ({ name: day(d.day), Clicks: d.clicks }))}>
                <XAxis dataKey="name" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }} interval="preserveStartEnd" minTickGap={28} />
                <YAxis allowDecimals={false} width={32} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }} />
                <Tooltip contentStyle={{ backgroundColor: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "12px" }} />
                <Area type="monotone" dataKey="Clicks" stroke="hsl(var(--primary))" fill="hsl(var(--primary))" fillOpacity={0.15} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
      <div className="grid md:grid-cols-2 gap-6">
        <Table title="Top searches" rows={r.top_queries} label={(q) => q} />
        <Table title="Top pages in search" rows={r.top_pages} label={pagePath} />
      </div>
      <p className="text-xs text-muted-foreground">Connected as {r.email}. Google publishes search data about 3 days late.</p>
    </ModernCard>
  );
}

export function SearchTab({ clientAccountId, days }: { clientAccountId: string; days: number }) {
  const gsc = useSearchConsole(clientAccountId, days);
  if (gsc.loading) return <Skeleton className="h-80 w-full rounded-2xl" />;
  if (gsc.active) return <Report gsc={gsc} />;

  if (gsc.error) {
    return (
      <ModernCard className="p-6 flex items-center gap-3 text-sm text-muted-foreground">
        <AlertTriangle className="h-4 w-4" /> Search Console data isn't available right now.
        <Button variant="ghost" size="sm" onClick={gsc.refresh}>Retry</Button>
      </ModernCard>
    );
  }

  if (gsc.report?.state === "no_site") {
    return (
      <ModernCard className="p-6">
        <div className="flex items-center justify-between gap-3 mb-3">
          <p className="text-sm text-muted-foreground">Connected as <b className="text-foreground">{gsc.status?.email}</b>. Choose the website to report on:</p>
          <Button variant="ghost" size="sm" onClick={gsc.disconnect} disabled={gsc.busy}>Disconnect</Button>
        </div>
        {!gsc.sites?.length ? (
          <p className="text-sm text-muted-foreground">This Google account has no verified websites in Search Console. Reconnect with the account that owns yours.</p>
        ) : (
          <ul className="space-y-2">
            {gsc.sites.map((s) => (
              <li key={s} className="flex items-center justify-between gap-3 rounded-xl border border-border/60 p-3">
                <p className="font-medium text-foreground truncate">{siteLabel(s)}{s.startsWith("sc-domain:") && <span className="ml-2 text-xs text-muted-foreground">whole domain</span>}</p>
                <Button size="sm" onClick={() => gsc.choose(s)} disabled={gsc.busy}>Use this</Button>
              </li>
            ))}
          </ul>
        )}
      </ModernCard>
    );
  }

  const reconnect = !!gsc.status?.connected;
  return (
    <ModernCard className="p-6">
      <div className="rounded-xl border border-border/60 bg-muted/30 p-5 space-y-3">
        <h4 className="font-semibold text-foreground">{reconnect ? "Reconnect Search Console" : "Connect Google Search Console"}</h4>
        <p className="text-sm text-muted-foreground">
          {reconnect ? "Your Google connection has expired. Reconnect to keep your search numbers up to date." : "See which searches bring people to your website and where you rank."}
        </p>
        <Button onClick={gsc.connect} disabled={gsc.busy}>
          {gsc.busy && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
          {reconnect ? "Reconnect Google" : "Connect Search Console"}
        </Button>
        <p className="text-xs text-muted-foreground flex items-center gap-1.5">
          <Lock className="h-3 w-3" /> View-only access to your search data. You can disconnect any time.
        </p>
      </div>
    </ModernCard>
  );
}
