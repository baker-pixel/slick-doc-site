import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BookOpen, ExternalLink } from "lucide-react";
import { buildKnowledge, pendingSuggestions, type ClaimInput, type ProfileInput } from "@/lib/knowledgeView";

// Claims and the brand kit are not in the generated types yet.
const loose = supabase as any;

function useKnowledge(clientAccountId: string) {
  return useQuery({
    queryKey: ["what-we-know", clientAccountId],
    staleTime: 60_000,
    queryFn: async () => {
      const [acct, claims, brand] = await Promise.all([
        loose.from("client_accounts").select("industry, website_summary, context_profile").eq("id", clientAccountId).maybeSingle(),
        // Clients can read facts, preferences and rules (not our learnings); see the client_claims policy.
        loose.from("client_claims").select("kind, value, source_type, quote, source_ref, status").eq("client_account_id", clientAccountId).in("status", ["active", "proposed"]).order("valid_from", { ascending: false }).limit(100),
        loose.from("brand_assets").select("id", { count: "exact", head: true }).eq("client_account_id", clientAccountId).eq("confirmed", true).eq("asset_type", "brand_voice"),
      ]);
      if (acct.error) throw acct.error;
      return {
        account: (acct.data ?? {}) as ProfileInput,
        claims: (claims.error ? [] : claims.data ?? []) as ClaimInput[],
        brandVoice: brand.error ? 0 : brand.count ?? 0,
      };
    },
  });
}

/**
 * Everything we hold about the business, in one read-only list, each line with where it came from. It stores
 * nothing: edits happen where they always did (Company Context below, the Brand Assets tab).
 */
export function WhatWeKnowCard({ clientAccountId, onNavigate }: { clientAccountId: string; onNavigate?: (tab: string) => void }) {
  const { data, isLoading, isError, refetch } = useKnowledge(clientAccountId);

  const toContext = () => document.getElementById("company-context")?.scrollIntoView({ behavior: "smooth", block: "start" });

  if (isLoading) return <Skeleton className="h-48 w-full rounded-2xl" />;
  if (isError || !data) {
    return (
      <Card className="border-0 bg-muted/30">
        <CardContent className="p-5 text-sm text-muted-foreground">
          We couldn't load this. <Button variant="link" className="h-auto p-0" onClick={() => refetch()}>Try again</Button>
        </CardContent>
      </Card>
    );
  }

  const sections = buildKnowledge(data.account, data.claims);
  const pending = pendingSuggestions(data.account);

  return (
    <Card className="border-0 bg-muted/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><BookOpen className="h-5 w-5 text-primary" />What we know about you</CardTitle>
        <CardDescription>Everything we use to write for you, and where each part came from. To change something, use the editor named next to it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {pending > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
            <span>We found {pending} {pending === 1 ? "thing" : "things"} on your website that {pending === 1 ? "is" : "are"} waiting for you to accept or dismiss.</span>
            <Button size="sm" variant="outline" onClick={toContext}>Review</Button>
          </div>
        )}

        {sections.length === 0 ? (
          <p className="text-sm text-muted-foreground">We don't hold anything about your business yet. Add your website or fill in Company Context below and it will appear here.</p>
        ) : sections.map((s) => (
          <div key={s.id} className="space-y-2">
            <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{s.title}</h4>
            <ul className="divide-y divide-border/50 rounded-lg bg-background/70">
              {s.items.map((i, idx) => (
                <li key={`${s.id}-${idx}`} className="flex items-start justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm">{i.text}</p>
                    {i.quote && (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        “{i.quote}”{" "}
                        {i.url && <a href={i.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 underline hover:text-foreground">page<ExternalLink className="h-3 w-3" /></a>}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{i.source}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}

        {data.brandVoice > 0 && (
          <p className="text-sm text-muted-foreground">
            Your brand voice ({data.brandVoice} confirmed {data.brandVoice === 1 ? "item" : "items"}) is kept in{" "}
            {onNavigate ? <button className="underline hover:text-foreground" onClick={() => onNavigate("brand")}>Brand Assets</button> : "Brand Assets"}.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
