import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { getEdgeErrorMessage, friendlyEdgeMessage } from "@/lib/edge-error";
import { AlertTriangle, ExternalLink, Loader2, Network, RefreshCw } from "lucide-react";
import { format } from "date-fns";

interface PageRef { url: string; title: string | null; matched: string[] }
interface ServiceRow { service: string; pages: PageRef[]; possible: PageRef[]; mentions: number; topics: number; published: number; last_posted_at: string | null }
interface KnowledgeMap {
  services: ServiceRow[];
  topics_unmatched: { topic: string; published: number }[];
  gaps: { services_without_page: string[]; services_never_posted: string[]; services_not_posted_since: string[] };
  counts: { services: number; pages: number; topics: number; edges: number };
  thin_site: boolean;
}

function Pages({ s }: { s: ServiceRow }) {
  if (s.pages.length === 0 && s.possible.length === 0) {
    return <span className="text-amber-700 dark:text-amber-400">{s.mentions > 0 ? `No page; mentioned on ${s.mentions}` : "No page found"}</span>;
  }
  const first = s.pages[0] ?? s.possible[0];
  const sure = s.pages.length > 0;
  return (
    <a href={first.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline" title={`matched: ${first.matched.join(", ")}`}>
      <span className="truncate max-w-[16rem]">{first.title || first.url}</span><ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
      {!sure && <Badge variant="outline" className="ml-1 px-1.5 py-0 text-[10px]">possibly</Badge>}
      {(sure ? s.pages.length : s.possible.length) > 1 && <span className="text-muted-foreground">+{(sure ? s.pages.length : s.possible.length) - 1}</span>}
    </a>
  );
}

export function ClientKnowledgeMapCard({ clientId, adminPassword }: { clientId: string; adminPassword: string }) {
  const [map, setMap] = useState<KnowledgeMap | null>(null);
  const [crawledAt, setCrawledAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await supabase.functions.invoke("client-knowledge-map", { body: { client_id: clientId, password: adminPassword } });
      if (res.error || res.data?.error) {
        const msg = (await getEdgeErrorMessage(res.error, res.data)) ?? res.data?.error;
        throw new Error(msg ? friendlyEdgeMessage(msg) : "Something went wrong");
      }
      setMap(res.data.map as KnowledgeMap);
      setCrawledAt(res.data.site?.crawled_at ?? null);
    } catch (e) {
      toast({ title: "Couldn't load the knowledge map", description: (e as Error).message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [clientId, adminPassword]);

  useEffect(() => { load(); }, [load]);

  const g = map?.gaps;
  return (
    <Card className="md:col-span-2">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2"><Network className="w-4 h-4" />Knowledge map</CardTitle>
            <CardDescription className="text-xs">
              Each service, the website page that covers it, and what we've posted about it. Matched by shared words, so read it as a pointer, not a verdict.
              {crawledAt && <> Site crawled {format(new Date(crawledAt), "MMM d")}.</>}
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" className="gap-1" onClick={load} disabled={loading}>
            {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Refresh
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading && !map ? (
          <div className="flex justify-center py-4"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
        ) : !map || map.services.length === 0 ? (
          <p className="text-sm text-muted-foreground">No services are listed for this client yet, so there is nothing to map. They come from Company Context.</p>
        ) : (
          <>
            {map.thin_site && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>This site gave us very little text to read (a one-page app, or every page sharing one title), so "no page" below may just mean we couldn't tell. Don't act on the page gaps for this client.</span>
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr><th className="px-3 py-2 text-left font-medium">Service</th><th className="px-3 py-2 text-left font-medium">Website page</th><th className="px-3 py-2 text-right font-medium">Topics</th><th className="px-3 py-2 text-right font-medium">Published</th><th className="px-3 py-2 text-right font-medium">Last posted</th></tr>
                </thead>
                <tbody className="divide-y">
                  {map.services.map((s) => (
                    <tr key={s.service}>
                      <td className="px-3 py-2 align-top">{s.service}</td>
                      <td className="px-3 py-2 align-top"><Pages s={s} /></td>
                      <td className="px-3 py-2 text-right tabular-nums align-top">{s.topics}</td>
                      <td className="px-3 py-2 text-right tabular-nums align-top">{s.published}</td>
                      <td className="px-3 py-2 text-right text-xs text-muted-foreground align-top">{s.last_posted_at ? format(new Date(s.last_posted_at), "MMM d") : "never"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {g && (g.services_never_posted.length > 0 || g.services_not_posted_since.length > 0 || (!map.thin_site && g.services_without_page.length > 0)) && (
              <div className="space-y-1 text-sm">
                {!map.thin_site && g.services_without_page.length > 0 && <p><b>No page for:</b> {g.services_without_page.join("; ")}</p>}
                {g.services_never_posted.length > 0 && <p><b>Never posted about:</b> {g.services_never_posted.join("; ")}</p>}
                {g.services_not_posted_since.length > 0 && <p><b>Nothing posted in 90 days:</b> {g.services_not_posted_since.join("; ")}</p>}
              </div>
            )}

            {map.topics_unmatched.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {map.topics_unmatched.length} of {map.counts.topics} post topics don't match any listed service (e.g. {map.topics_unmatched.slice(0, 2).map((t) => `"${t.topic}"`).join(", ")}). That's fine for general topics; it can also mean the services list is out of date.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
