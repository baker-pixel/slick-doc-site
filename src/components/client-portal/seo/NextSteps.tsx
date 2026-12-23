import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ListChecks, CheckCircle2, ShieldCheck } from "lucide-react";
import { InfoTip } from "./SeoPrimitives";
import type { GroupedFinding } from "./seoTypes";
import { appliedProgress, type AppliedFix } from "@/lib/seoAppliedFixes";

const VISIBLE = 5;

interface Props {
  steps: GroupedFinding[];
  working: string[];
  /** True once an audit exists, so an empty list means "nothing to fix", not "not loaded". */
  hasAudit: boolean;
  /** Only true when the WordPress plugin is connected; otherwise "we can apply this" would be a promise we can't keep. */
  canApply: boolean;
  /** Fixes applied since the audit ran. The audit is a snapshot, so these still show as open until the next one. */
  applied?: AppliedFix[];
}

/** One prioritised to-do list from the audit, plus what's already going well. */
export function NextSteps({ steps, working, hasAudit, canApply, applied = [] }: Props) {
  const [showAll, setShowAll] = useState(false);
  if (!hasAudit) return null;
  const shown = showAll ? steps : steps.slice(0, VISIBLE);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Card className={working.length > 0 ? "lg:col-span-2" : "lg:col-span-3"}>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <ListChecks className="h-4 w-4 text-primary" />
            What to do next
            {steps.length > 0 && <Badge variant="secondary">{steps.length}</Badge>}
            <InfoTip text="Ordered by what will help most for the least effort. We've translated the technical details into plain English." />
          </CardTitle>
        </CardHeader>
        <CardContent>
          {steps.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              Nothing needs fixing right now.
            </div>
          ) : (
            <ol className="space-y-3">
              {shown.map(({ finding: f, pageCount, pages }, i) => {
                const progress = appliedProgress(f.check_id, pages, applied);
                const fullyApplied = !!progress && progress.done >= progress.total;
                return (
                <li key={f.check_id} className="flex items-start gap-3">
                  <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                    f.severity === "critical"
                      ? "bg-red-500/15 text-red-600 dark:text-red-400"
                      : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                  }`}>{i + 1}</span>
                  <div className="text-sm min-w-0">
                    <p>
                      {f.plain_english}
                      {pageCount > 1 && <span className="text-muted-foreground"> ({pageCount} pages)</span>}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {f.severity === "critical" && (
                        <Badge variant="secondary" className="bg-red-500/10 text-red-700 dark:text-red-400 border-transparent text-[10px]">Important</Badge>
                      )}
                      {f.effort <= 2 && (
                        <Badge variant="secondary" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-transparent text-[10px]">Quick win</Badge>
                      )}
                      {progress && (
                        <Badge variant="secondary" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-transparent text-[10px]">
                          {fullyApplied ? "Applied" : `Applied to ${progress.done} of ${progress.total} pages`} · we'll confirm at the next check
                        </Badge>
                      )}
                      {f.wp_applyable && !fullyApplied && (canApply
                        ? <Badge variant="secondary" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-transparent text-[10px]">We can apply this for you</Badge>
                        : <Badge variant="secondary" className="bg-muted text-muted-foreground border-transparent text-[10px]">One-click once WordPress is connected</Badge>)}
                    </div>
                  </div>
                </li>
                );
              })}
            </ol>
          )}
          {steps.length > VISIBLE && (
            <button
              className="mt-3 text-xs text-primary underline-offset-2 hover:underline"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? "Show less" : `Show ${steps.length - VISIBLE} more`}
            </button>
          )}
        </CardContent>
      </Card>

      {working.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              What's working
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1.5">
              {working.map((item, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 mt-0.5 shrink-0" />
                  {item}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
