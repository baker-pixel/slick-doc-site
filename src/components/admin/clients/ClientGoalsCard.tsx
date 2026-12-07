import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { getEdgeErrorMessage, friendlyEdgeMessage } from "@/lib/edge-error";
import { Check, Loader2, Sparkles, Target, X } from "lucide-react";
import { format } from "date-fns";

interface Goal {
  id: string;
  engine: string;
  objective: string;
  metric: string | null;
  metric_label: string;
  unit: string;
  baseline_value: number | string | null;
  target_value: number | string | null;
  current_value: number | null;
  due_date: string | null;
  status: "proposed" | "active";
  source: "admin" | "proposed";
  rationale: string | null;
}

const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));

/** How far from the baseline toward the target the current value is, 0-100. Null when it cannot be told. */
function progressPct(g: Goal): number | null {
  const cur = g.current_value;
  const target = num(g.target_value);
  const base = num(g.baseline_value);
  if (cur === null || target === null) return null;
  // A score is measured from where it started; a per-30-days count is measured from zero.
  const from = g.metric === "seo_score" && base !== null ? base : 0;
  if (target <= from) return null;
  return Math.max(0, Math.min(100, Math.round(((cur - from) / (target - from)) * 100)));
}

export function ClientGoalsCard({ clientId, adminPassword }: { clientId: string; adminPassword: string }) {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [proposing, setProposing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});

  const call = useCallback(async (body: Record<string, unknown>) => {
    const res = await supabase.functions.invoke("client-goals", { body: { ...body, password: adminPassword } });
    if (res.error || res.data?.error) {
      const msg = (await getEdgeErrorMessage(res.error, res.data)) ?? res.data?.error;
      throw new Error(msg ? friendlyEdgeMessage(msg) : "Something went wrong");
    }
    return res.data;
  }, [adminPassword]);

  const load = useCallback(async () => {
    try {
      const data = await call({ action: "list", client_id: clientId });
      setGoals((data.goals ?? []) as Goal[]);
    } catch (e) {
      toast({ title: "Couldn't load goals", description: (e as Error).message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [call, clientId]);

  useEffect(() => { setLoading(true); setEdits({}); load(); }, [load]);

  const propose = async () => {
    setProposing(true);
    try {
      const data = await call({ action: "propose", client_id: clientId });
      toast({
        title: data.proposed > 0 ? `${data.proposed} goal${data.proposed === 1 ? "" : "s"} proposed` : "Nothing new to propose",
        description: data.proposed > 0 ? "Review the targets, then confirm." : "Every measurable goal already has one, or there is no data to set a target against yet.",
      });
      await load();
    } catch (e) {
      toast({ title: "Couldn't propose goals", description: (e as Error).message, variant: "destructive" });
    } finally {
      setProposing(false);
    }
  };

  const act = async (g: Goal, action: "confirm" | "dismiss") => {
    setBusyId(g.id);
    try {
      const body: Record<string, unknown> = { action, goal_id: g.id };
      if (action === "confirm" && edits[g.id] !== undefined && edits[g.id] !== "") body.target_value = Number(edits[g.id]);
      await call(body);
      toast({ title: action === "confirm" ? "Goal confirmed" : "Proposal dismissed" });
      await load();
    } catch (e) {
      toast({ title: action === "confirm" ? "Couldn't confirm" : "Couldn't dismiss", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  const proposed = goals.filter((g) => g.status === "proposed");
  const active = goals.filter((g) => g.status === "active");

  const row = (g: Goal) => {
    const pct = progressPct(g);
    const cur = g.current_value;
    return (
      <div key={g.id} className="rounded-lg border p-3 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{g.objective}</p>
            <p className="text-xs text-muted-foreground">
              {g.metric_label} {g.unit && `(${g.unit})`}
              {g.due_date && <> · due {format(new Date(g.due_date + "T00:00:00"), "MMM d")}</>}
            </p>
          </div>
          <Badge variant={g.status === "active" ? "default" : "outline"}>{g.status === "active" ? "Active" : "Proposed"}</Badge>
        </div>

        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span>Start <b className="text-foreground">{num(g.baseline_value) ?? "?"}</b></span>
          <span>Now <b className="text-foreground">{cur === null ? "not measured yet" : cur}</b></span>
          <span>Target <b className="text-foreground">{num(g.target_value) ?? "?"}</b></span>
        </div>
        {pct !== null && <Progress value={pct} className="h-1.5" />}

        {g.status === "proposed" && (
          <>
            {g.rationale && <p className="text-xs text-muted-foreground">{g.rationale}</p>}
            <div className="flex items-center gap-2">
              <Input
                type="number" inputMode="numeric" className="h-8 w-24" placeholder={String(num(g.target_value) ?? "")}
                value={edits[g.id] ?? ""} onChange={(e) => setEdits((s) => ({ ...s, [g.id]: e.target.value }))}
                aria-label="Edit target" disabled={busyId === g.id}
              />
              <Button size="sm" className="gap-1" disabled={busyId === g.id} onClick={() => act(g, "confirm")}>
                {busyId === g.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} Confirm
              </Button>
              <Button size="sm" variant="ghost" className="gap-1" disabled={busyId === g.id} onClick={() => act(g, "dismiss")}>
                <X className="w-3 h-3" /> Dismiss
              </Button>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <Card className="md:col-span-2">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2"><Target className="w-4 h-4" />Goals</CardTitle>
            <CardDescription className="text-xs">
              Targets come from measured numbers and the client's plan. Clients don't see a goal until you confirm it.
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" className="gap-1" onClick={propose} disabled={proposing || loading}>
            {proposing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />} Suggest goals
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? (
          <div className="flex justify-center py-4"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>
        ) : goals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No goals yet. Use "Suggest goals" to propose some from this client's data.</p>
        ) : (
          <>
            {proposed.length > 0 && <div className="space-y-2">{proposed.map(row)}</div>}
            {active.length > 0 && <div className="space-y-2">{active.map(row)}</div>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
