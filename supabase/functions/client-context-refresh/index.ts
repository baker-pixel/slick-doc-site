import { syncProfileClaims } from "../_shared/client/profileClaims.ts";
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requirePipelineAuth } from "../_shared/core/auth.ts";
import { refineClientContext } from "../_shared/client/contextRefine.ts";
import { refreshSocialPlanProgress, upsertSocialStrategy } from "../_shared/social/strategist/socialStrategy.ts";
import { tierPolicy } from "../_shared/billing/tierPolicy.ts";
import { refreshProspectProject } from "../_shared/outreach/prospectProject.ts";
import { filterEngagedClients } from "../_shared/client/engagedClients.ts";
import { dueForRegen } from "../_shared/billing/billingPeriod.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// The pull-based maintenance pass (blackboard feedback model). Per client, on
// a cadence, it:
//   1. refines the shared context from recent outcomes (the feedback loop),
//   2. ensures a Social Media Plan exists (pull, not onboarding-triggered),
//   3. regenerates its pillars once PILLAR_REGEN_DAYS has passed since they
//      were last generated -- anchored to whenever that client's plan was
//      created (their own signup date), not the calendar 1st, same as
//      tierPolicy.seo.reauditCadenceDays.
// It writes only to context/projects and triggers no downstream work -- every
// agent independently picks up the refined context on its own next run.
const MAX_PER_RUN = 8;
const PILLAR_REGEN_DAYS = 30;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const denied = await requirePipelineAuth(req, supabase, corsHeaders);
  if (denied) return denied;
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    const { data: rawClients } = await supabase
      .from("client_accounts")
      .select("id, business_name, industry, tier, context_profile, onboarded_at, created_at")
      .eq("status", "active")
      .not("context_profile", "is", null)
      .limit(MAX_PER_RUN);

    // Skip clients whose portal invite was never accepted -- refined context
    // and plan progress only matter once someone can log in to see them.
    const clients = await filterEngagedClients(supabase, rawClients ?? []);

    const results: { client: string; refined: boolean; social: string }[] = [];
    for (const c of clients ?? []) {
      let refined = false;
      let social = "exists";
      try {
        const r = await refineClientContext(supabase, c.id);
        refined = r.refined;
      } catch (e) {
        console.error("refine failed", c.id, e);
      }
      try {
        // Mirror what the client has accepted or typed (verified facts, never-say words) into claims.
        await syncProfileClaims(supabase, c.id);
      } catch (e) {
        console.error("profile claims sync failed", c.id, e);
      }
      try {
        const { data: existing } = await supabase
          .from("client_projects").select("id, pillars_generated_at")
          .eq("client_account_id", c.id).eq("kind", "social").maybeSingle();
        if (!existing) {
          const res = await upsertSocialStrategy(supabase, c, tierPolicy(c.tier));
          social = res.projectId ? "created" : "failed";
        } else if (dueForRegen(existing.pillars_generated_at, PILLAR_REGEN_DAYS)) {
          const res = await upsertSocialStrategy(supabase, c, tierPolicy(c.tier));
          social = res.projectId ? "regenerated" : "failed";
        } else {
          // Not due yet: keep progress honest on the weekly cadence
          // (publish-time refreshes cover the common path; this catches
          // billing-period rollover, where progress resets to a new
          // denominator on the client's own signup anniversary).
          await refreshSocialPlanProgress(
            supabase, c.id, tierPolicy(c.tier).social.postsPerMonth, c.onboarded_at ?? c.created_at,
          );
        }
      } catch (e) {
        console.error("social strategy ensure failed", c.id, e);
        social = "error";
      }
      try {
        // Weekly catch-all for the prospect funnel project — covers status
        // changes made outside discovery/drip (admin Replied/Pause buttons).
        if (tierPolicy(c.tier).prospect.enabled) {
          await refreshProspectProject(supabase, c.id);
        }
      } catch (e) {
        console.error("prospect project refresh failed", c.id, e);
      }
      results.push({ client: c.business_name, refined, social });
    }

    console.log(`client-context-refresh: ${results.length} clients processed`);
    return json({ processed: results.length, results });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("client-context-refresh error:", msg);
    return json({ error: msg }, 500);
  }
});
