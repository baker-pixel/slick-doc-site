// deno-lint-ignore-file no-explicit-any
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/core/http.ts";
import { serviceClient } from "../_shared/core/supabase.ts";
import { checkAdminAuth } from "../_shared/core/auth.ts";
import { tierPolicy } from "../_shared/billing/tierPolicy.ts";
import { GOAL_METRICS, isGoalMetric, readGoalMetrics, validateTarget, type GoalMetricId } from "../_shared/client/goalMetrics.ts";
import { proposeGoals } from "../_shared/client/goalProposal.ts";

// Admin-only. Goals are proposed from measured data and the client's tier, and only an admin can turn a
// proposal into an active goal (docs/client-progress-redesign.md, phase 1).
//   propose  { client_id }                              -> inserts 'proposed' goals for metrics with no open goal
//   list     { client_id }                              -> proposed + active goals, each with its current reading
//   confirm  { goal_id, target_value?, due_date?, objective? } -> proposed -> active (target may be edited first)
//   dismiss  { goal_id }                                -> proposed -> dropped
const isDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const supabase = serviceClient();
  try {
    const body = await req.json().catch(() => ({}));
    const auth = await checkAdminAuth(req, supabase, typeof body.password === "string" ? body.password : null);
    if (!auth.authorized) return jsonResponse({ error: "Unauthorized" }, 401);
    const adminLabel = auth.userId ?? "admin-password";
    const action = body.action;

    if (action === "propose" || action === "list") {
      const clientId: string | undefined = body.client_id;
      if (!clientId) return jsonResponse({ error: "client_id is required" }, 400);

      const { data: client } = await supabase.from("client_accounts").select("id, tier, status").eq("id", clientId).maybeSingle();
      if (!client) return jsonResponse({ error: "Client not found" }, 404);

      const readings = await readGoalMetrics(supabase, clientId, 30);

      const { data: openGoals, error: goalsErr } = await supabase.from("client_goals")
        .select("id, engine, objective, metric, baseline_value, target_value, due_date, status, source, rationale, evidence, confirmed_at, created_at")
        .eq("client_account_id", clientId).in("status", ["proposed", "active"]).order("created_at");
      if (goalsErr) throw goalsErr;

      if (action === "propose") {
        const { data: cycle } = await supabase.from("client_cycles").select("period_end")
          .eq("client_account_id", clientId).eq("status", "active").order("period_start", { ascending: false }).limit(1).maybeSingle();
        const due = cycle?.period_end ? String(cycle.period_end).slice(0, 10) : new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
        const proposals = proposeGoals({
          policy: tierPolicy(client.tier),
          baselines: { seo_score: readings.seo_score.value, posts: readings.posts.value, leads: readings.leads.value },
          open: (openGoals ?? []).map((g: any) => g.metric).filter(isGoalMetric),
          dueDate: due,
        });
        const created: string[] = [];
        for (const p of proposals) {
          const { data, error } = await supabase.from("client_goals").insert({
            client_account_id: clientId, engine: p.engine, objective: p.objective, metric: p.metric,
            baseline_value: p.baseline_value, target_value: p.target_value, due_date: p.due_date,
            status: "proposed", source: "proposed", rationale: p.rationale, evidence: p.evidence, created_by: "system",
          }).select("id").single();
          // 23505: another proposal run got there first (one open goal per client and metric). Not an error.
          if (error) { if (error.code === "23505") continue; throw error; }
          created.push(data.id);
        }
        return jsonResponse({ proposed: created.length, goal_ids: created });
      }

      const goals = (openGoals ?? []).map((g: any) => {
        const m = isGoalMetric(g.metric) ? GOAL_METRICS[g.metric as GoalMetricId] : null;
        const reading = m ? readings[m.id] : null;
        return { ...g, metric_label: m?.label ?? g.metric, unit: m?.unit ?? "", current_value: reading?.value ?? null };
      });
      return jsonResponse({ goals });
    }

    if (action === "confirm" || action === "dismiss") {
      const goalId: string | undefined = body.goal_id;
      if (!goalId) return jsonResponse({ error: "goal_id is required" }, 400);
      const { data: goal } = await supabase.from("client_goals").select("*").eq("id", goalId).maybeSingle();
      if (!goal) return jsonResponse({ error: "Goal not found" }, 404);
      if (goal.status !== "proposed") return jsonResponse({ error: `Only a proposed goal can be ${action}ed (this one is ${goal.status})` }, 409);

      if (action === "dismiss") {
        const { error } = await supabase.from("client_goals").update({ status: "dropped", updated_at: new Date().toISOString() }).eq("id", goalId).eq("status", "proposed");
        if (error) throw error;
        return jsonResponse({ ok: true });
      }

      const patch: Record<string, unknown> = { status: "active", confirmed_by: adminLabel, confirmed_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      if (!isGoalMetric(goal.metric)) return jsonResponse({ error: "This goal's metric is not in the registry" }, 422);
      if (body.target_value !== undefined) {
        const target = typeof body.target_value === "string" ? Number(body.target_value) : body.target_value;
        const problem = validateTarget(goal.metric, goal.baseline_value === null ? null : Number(goal.baseline_value), target);
        if (problem) return jsonResponse({ error: problem }, 422);
        patch.target_value = target;
      }
      if (body.due_date !== undefined) {
        if (!isDate(body.due_date)) return jsonResponse({ error: "due_date must be YYYY-MM-DD" }, 422);
        patch.due_date = body.due_date;
      }
      if (body.objective !== undefined) {
        const o = String(body.objective).trim();
        if (!o || o.length > 300) return jsonResponse({ error: "objective must be 1-300 characters" }, 422);
        patch.objective = o;
      }
      // .eq("status","proposed") makes a double-click or a second admin harmless: the second one updates nothing.
      const { data: updated, error } = await supabase.from("client_goals").update(patch).eq("id", goalId).eq("status", "proposed").select("id");
      if (error) throw error;
      if (!updated?.length) return jsonResponse({ error: "Goal was already handled" }, 409);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error("client-goals error:", e instanceof Error ? e.message : e);
    return errorResponse(e);
  }
});
