import { AlertTriangle, Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { ago, type Facts } from "@/lib/agentFacts";

interface Props {
  facts: Facts;
  onFix?: () => void;
}

/** The numbers an agent has produced, on its card. Renders nothing when there is nothing to say. */
export function AgentFactsStrip({ facts, onFix }: Props) {
  const last = ago(facts.lastActivityAt);
  if (facts.tiles.length === 0 && !last) return null;
  return (
    <div className="mb-4 space-y-3">
      {facts.tiles.length > 0 && (
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {facts.tiles.map((t) => (
            <div
              key={t.label}
              className={cn(
                "rounded-lg border px-3 py-2",
                t.tone === "warn" ? "border-amber-500/40 bg-amber-500/10" : "border-border/50 bg-muted/30",
              )}
            >
              <dd className={cn("text-lg font-semibold leading-tight", t.tone === "warn" && "text-amber-700 dark:text-amber-400")}>{t.value}</dd>
              <dt className="text-xs text-muted-foreground">{t.label}</dt>
            </div>
          ))}
        </dl>
      )}
      {last && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          Last activity {last}
        </p>
      )}
      {facts.warning && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{facts.warning}</span>
          {onFix && (
            <button type="button" onClick={onFix} className="shrink-0 font-medium underline underline-offset-2 hover:no-underline">
              Review
            </button>
          )}
        </div>
      )}
    </div>
  );
}
