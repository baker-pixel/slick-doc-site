import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Loader2, Globe, TrendingUp } from "lucide-react";
import { ScoreRing, InfoTip } from "./SeoPrimitives";
import { SCORE_TOOLTIPS, scoreColor, type Audit } from "./seoTypes";

interface Props {
  audit: Audit | null;
  loading: boolean;
  hasWebsiteUrl: boolean;
}

export function ScoreOverview({ audit, loading, hasWebsiteUrl }: Props) {
  if (loading) {
    return (
      <Card><CardContent className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </CardContent></Card>
    );
  }

  const result = audit?.results;

  if (!audit) {
    return (
      <Card><CardContent className="py-12 text-center text-muted-foreground">
        <Globe className="h-10 w-10 mx-auto mb-3 opacity-40" />
        {hasWebsiteUrl ? (
          <>
            <p className="font-medium">No audit run yet</p>
            <p className="text-sm mt-1">Your Orange Door team will run your first SEO audit soon.</p>
          </>
        ) : (
          <>
            <p className="font-medium text-orange-600 dark:text-orange-400">Waiting on you: add your website</p>
            <p className="text-sm mt-1">We can't audit or fix anything without a site to crawl. Add your website URL under "Confirm Business Information" on Home, or Settings → Company Context.</p>
          </>
        )}
      </CardContent></Card>
    );
  }

  if (audit.status === "inconclusive" || result?.status === "inconclusive") {
    return (
      <Card><CardContent className="py-12 text-center text-muted-foreground">
        <Globe className="h-10 w-10 mx-auto mb-3 opacity-40" />
        <p className="font-medium">We couldn't check your site this time</p>
        <p className="text-sm mt-1">
          {result?.reason ?? "Your website didn't respond when we tried to analyse it. We'll retry automatically."}
        </p>
      </CardContent></Card>
    );
  }

  const score = audit.score ?? result?.overall_score ?? null;
  const pages = result?.pages_analyzed?.length ?? 0;
  // Only audits that name the issues are trusted; see resolved_items in seoTypes.
  const resolved = result?.diff?.resolved_items?.length ?? 0;
  const regressed = result?.diff?.regressed ?? 0;

  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex flex-col md:flex-row gap-8 items-center md:items-start">
          {score !== null && <ScoreRing score={score} />}

          <div className="flex-1 space-y-3 w-full">
            <div>
              <p className="font-semibold text-lg">Your website's SEO score</p>
              <p className="text-xs text-muted-foreground">
                {pages > 0 ? `${pages} pages analysed · ` : ""}checked {new Date(audit.created_at).toLocaleDateString()}
              </p>
            </div>

            {(resolved > 0 || regressed > 0) && (
              <div className="flex flex-wrap gap-2 text-xs">
                {resolved > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 px-2.5 py-1">
                    <TrendingUp className="h-3 w-3" />
                    {resolved} issue{resolved !== 1 ? "s" : ""} no longer found since last check
                  </span>
                )}
                {regressed > 0 && (
                  <span className="rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-2.5 py-1">
                    {regressed} previously fixed issue{regressed !== 1 ? "s" : ""} came back
                  </span>
                )}
              </div>
            )}

            {result?.subscores && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                {Object.entries(result.subscores).map(([key, val]) => {
                  const meta = SCORE_TOOLTIPS[key];
                  if (val === null || val === undefined || !meta) return null;
                  return (
                    <div key={key} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-1">
                        <span className="flex items-center gap-1 text-muted-foreground">
                          {meta.label}
                          <InfoTip text={meta.explain} />
                        </span>
                        <span className={`font-semibold ${scoreColor(val)}`}>{val}</span>
                      </div>
                      <Progress value={val} className="h-1.5" />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
