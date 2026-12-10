import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Sparkles, Loader2, Lock, MessageSquare, CheckCircle2, XCircle } from "lucide-react";
import { ScoreRing, InfoTip } from "./SeoPrimitives";
import type { AiVisibilityScore, AiReadinessScore } from "./seoTypes";

interface Props {
  loading: boolean;
  tier: string | null;
  visibility: AiVisibilityScore | null;
  readiness: AiReadinessScore | null;
}

/** Whether ChatGPT/Claude mention the business: separate from Google rankings. */
export function AiSearchCard({ loading, tier, visibility, readiness }: Props) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          AI Search Visibility
          <InfoTip text="Separate from Google rankings: this tracks whether ChatGPT and Claude actually mention your business when someone asks for a recommendation in your category." />
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : tier === "foundation" ? (
          <div className="flex items-start gap-3 py-2 text-muted-foreground">
            <Lock className="h-5 w-5 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-foreground">Available on Growth &amp; Transformation plans</p>
              <p className="text-xs mt-1">We check monthly whether ChatGPT and Claude recommend you when someone asks for a business like yours nearby.</p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {visibility ? (
              <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start">
                <ScoreRing score={visibility.total_score} size={90} />
                <div className="flex-1 space-y-1.5 w-full text-sm">
                  <p className="flex items-center gap-1.5">
                    <MessageSquare className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    Mentioned in <span className="font-semibold">{Math.round(visibility.mention_rate * 100)}%</span> of test questions this month
                  </p>
                  {visibility.avg_position !== null && (
                    <p className="text-muted-foreground">Average rank when mentioned: #{visibility.avg_position.toFixed(1)}</p>
                  )}
                  <p className="text-xs text-muted-foreground/70">Last checked {new Date(visibility.computed_at).toLocaleDateString()} · rechecked monthly</p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground py-2">
                Your first check is queued — results land within your first monthly cycle.
              </p>
            )}

            {readiness && (
              <div className="border-t pt-3">
                <p className="text-xs text-muted-foreground mb-2">
                  How legible your site is to AI crawlers (checked {new Date(readiness.computed_at).toLocaleDateString()}):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: "Schema markup", ok: readiness.schema_score >= 15 },
                    { label: "llms.txt", ok: readiness.llms_txt_score >= 4 },
                    { label: "FAQ structure", ok: readiness.faq_structure_score >= 14 },
                    { label: "Crawlable by AI bots", ok: readiness.crawlability_score >= 10 },
                  ].map((item) => (
                    <Badge
                      key={item.label}
                      variant="secondary"
                      className={item.ok
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-transparent"
                        : "bg-red-500/10 text-red-700 dark:text-red-400 border-transparent"}
                    >
                      {item.ok ? <CheckCircle2 className="h-3 w-3 mr-1" /> : <XCircle className="h-3 w-3 mr-1" />}
                      {item.label}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
