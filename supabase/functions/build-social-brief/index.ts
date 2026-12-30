import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/core/http.ts";
import { requirePipelineAuth } from "../_shared/core/auth.ts";
import { buildSocialBrief } from "../_shared/social/strategist/socialBrief.ts";

// Builds the social strategy brief for one client's current cycle.
//   { client_id }                 -> returns the brief, saves nothing (a dry run)
//   { client_id, apply: true }    -> saves it on the cycle (refused when the review is off for the client, or the
//                                    cycle already has its brief unless "rebuild": true). Shadow: stored only.
//                                    Live: captions use it. The brief recommends a split; it never changes one: to
//                                    apply it, save the channel plan through save-channel-plan.
// Admin or internal callers only.
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const denied = await requirePipelineAuth(req, supabase, corsHeaders);
  if (denied) return denied;

  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  try {
    const body = await req.json().catch(() => ({}));
    if (typeof body.client_id !== "string") return json({ error: "client_id is required" }, 400);
    const out = await buildSocialBrief(supabase, body.client_id, { apply: body.apply === true, rebuild: body.rebuild === true });
    if ("error" in out) return json(out, 422);
    return json(out);
  } catch (e) {
    console.error("build-social-brief failed:", e instanceof Error ? e.message : e);
    return json({ error: e instanceof Error ? e.message : "failed" }, 500);
  }
});
