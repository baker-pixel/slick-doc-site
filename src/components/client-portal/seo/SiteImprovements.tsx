import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Wand2, Loader2, RefreshCw, CheckCircle2, AlertTriangle, XCircle, Zap } from "lucide-react";
import { InfoTip } from "./SeoPrimitives";
import { WP_FIELD_LABELS, type WpFix } from "./seoTypes";

const VISIBLE = 8;

function WpFixCard({ fix, applying, onApply, onDismiss }: {
  fix: WpFix; applying: boolean; onApply: () => void; onDismiss: () => void;
}) {
  const label = WP_FIELD_LABELS[fix.field] ?? fix.field;
  return (
    <div className="p-4 space-y-3 border-b last:border-0">
      <div>
        <p className="text-xs text-muted-foreground mb-0.5">
          {fix.page_url ? (
            <a href={fix.page_url} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
              {fix.page_title ?? fix.page_url}
            </a>
          ) : (
            fix.page_title ?? "Page"
          )}{" "}
          · {label}
        </p>
        <p className="text-sm font-medium">
          {fix.current_value ? `Update your ${label.toLowerCase()}` : `Add a ${label.toLowerCase()} to this page`}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
        <div>
          <p className="text-muted-foreground mb-1">Currently</p>
          <p className={`rounded px-2 py-1.5 font-mono break-words leading-relaxed ${
            fix.current_value ? "bg-muted/60" : "bg-red-500/10 text-red-700 dark:text-red-400 italic"
          }`}>
            {fix.current_value || "empty"}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground mb-1">Suggested</p>
          <p className="rounded px-2 py-1.5 font-mono break-words leading-relaxed bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
            {fix.suggested_value}
          </p>
        </div>
      </div>

      {fix.error_message && (
        <div className="flex items-start gap-1.5 text-xs text-destructive bg-destructive/5 rounded p-2">
          <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
          {fix.error_message}
        </div>
      )}

      <div className="flex gap-2 pt-1">
        <Button size="sm" className="gap-1.5" onClick={onApply} disabled={applying}>
          {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
          {fix.status === "failed" ? "Retry" : "Do it for me"}
        </Button>
        <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive gap-1.5 ml-auto" onClick={onDismiss}>
          <XCircle className="h-3.5 w-3.5" />
          Not now
        </Button>
      </div>
    </div>
  );
}

interface Props {
  fixes: WpFix[];
  loading: boolean;
  scanning: boolean;
  unreachable: boolean;
  applyingId: string | null;
  onScan: () => void;
  onApply: (fix: WpFix) => void;
  onDismiss: (id: string) => void;
}

/** One-click fixes the plugin can make on the client's WordPress site. */
export function SiteImprovements({ fixes, loading, scanning, unreachable, applyingId, onScan, onApply, onDismiss }: Props) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? fixes : fixes.slice(0, VISIBLE);
  const hidden = fixes.length - visible.length;
  const initialScan = scanning && fixes.length === 0;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Wand2 className="h-4 w-4 text-primary" />
            Ready to apply
            {fixes.length > 0 && <Badge variant="secondary">{fixes.length}</Badge>}
            <InfoTip text="Improvements found on your WordPress site. Each can be applied automatically in one click, and undone from the change history below." />
          </CardTitle>
          <Button size="sm" variant="outline" onClick={onScan} disabled={scanning} className="gap-1.5">
            {scanning
              ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Scanning…</>
              : <><RefreshCw className="h-3.5 w-3.5" /> Scan site</>}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {loading || initialScan ? (
          <div className="flex flex-col items-center justify-center py-12 text-muted-foreground gap-2">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            <p className="text-sm font-medium">Setting up your SEO data…</p>
            <p className="text-xs">Scanning your WordPress site for the first time. This takes about 30 seconds.</p>
          </div>
        ) : unreachable && fixes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
            <AlertTriangle className="h-8 w-8 mb-2 text-destructive" />
            <p className="text-sm font-medium">Can't check right now</p>
            <p className="text-xs mt-1">Your site didn't respond to the last scan. Click "Scan site" to try again.</p>
          </div>
        ) : fixes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
            <CheckCircle2 className="h-8 w-8 mb-2 text-emerald-500" />
            <p className="text-sm font-medium">All caught up!</p>
            <p className="text-xs mt-1">No pending improvements right now.</p>
          </div>
        ) : (
          <>
            {visible.map((fix) => (
              <WpFixCard
                key={fix.id}
                fix={fix}
                applying={applyingId === fix.id}
                onApply={() => onApply(fix)}
                onDismiss={() => onDismiss(fix.id)}
              />
            ))}
            {fixes.length > VISIBLE && (
              <div className="px-4 py-3 border-t">
                <button className="text-xs text-primary underline-offset-2 hover:underline" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? "Show less" : `Show ${hidden} more improvement${hidden !== 1 ? "s" : ""}`}
                </button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
