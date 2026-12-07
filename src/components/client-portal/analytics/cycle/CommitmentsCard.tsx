import { CheckCircle2, CircleDashed, CircleDot, CircleSlash } from "lucide-react";
import { cn } from "@/lib/utils";
import { DELIVERY_WORDS, fmtCount, windowActual, type Commitment, type DeliveryRow, type DeliveryStatus } from "@/lib/cycleView";
import type { CycleWindowMetrics } from "@/hooks/use-cycle-metrics";

const STYLE: Record<DeliveryStatus, { icon: typeof CheckCircle2; tone: string }> = {
  met: { icon: CheckCircle2, tone: "text-emerald-600 dark:text-emerald-400" },
  partial: { icon: CircleDot, tone: "text-amber-600 dark:text-amber-400" },
  missed: { icon: CircleSlash, tone: "text-rose-600 dark:text-rose-400" },
  unmeasured: { icon: CircleDashed, tone: "text-muted-foreground" },
};

interface Props {
  commitments: Commitment[];
  /** Present once the cycle has closed: computed from real numbers, never written by hand. */
  delivery: DeliveryRow[] | null;
  /** The cycle's numbers so far, for a cycle still running. */
  window: CycleWindowMetrics | null;
  rationale?: string;
  closed: boolean;
}

/**
 * What we promised for this cycle and how it is going. A running cycle shows progress so far and no
 * verdict; a closed cycle shows what was done, in plain words. A missing measurement says so instead of
 * reading as zero.
 */
export function CommitmentsCard({ commitments, delivery, window, rationale, closed }: Props) {
  if (commitments.length === 0) return null;
  const byId = new Map((delivery ?? []).map((d) => [d.commitment_id, d]));

  return (
    <div className="rounded-2xl border border-border/50 bg-card p-5 sm:p-6">
      <h3 className="text-sm font-semibold">{closed ? "What we committed to, and what we delivered" : "What we committed to this cycle"}</h3>
      {rationale && <p className="mt-1 text-xs text-muted-foreground">{rationale}</p>}

      <ul className="mt-4 divide-y divide-border/50">
        {commitments.map((c) => {
          const d = byId.get(c.id);
          const live = window ? windowActual(c.metric, window) : null;
          const actual = d ? d.actual : live;
          const S = d ? STYLE[d.status] : null;
          const Icon = S?.icon;
          return (
            <li key={c.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{c.label}</p>
                <p className="text-xs text-muted-foreground">
                  {actual === null ? "Not measured yet" : `${fmtCount(actual)} of ${fmtCount(c.target)}${closed ? "" : " so far"}`}
                </p>
              </div>
              {d && S && Icon && (
                <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs font-medium", S.tone)}>
                  <Icon className="h-4 w-4" aria-hidden="true" />{DELIVERY_WORDS[d.status]}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {closed && !delivery && <p className="mt-2 text-xs text-muted-foreground">The result for this cycle is still being worked out.</p>}
    </div>
  );
}
