import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/core/http.ts";
import { callAI, AIError, NO_FABRICATION_GUARDRAIL } from "../_shared/ai/ai.ts";
import { checkClientOrAdminAuth } from "../_shared/core/auth.ts";
import { buildComposerPrompt, pickComposerPlatform, splitHashtags } from "../_shared/social/writer/composerPrompt.ts";
import { getClientBrandKit, brandKitToPromptBlock } from "../_shared/client/brandKit.ts";
import { usableClaimsByClient, claimsToPrompt } from "../_shared/client/claims.ts";
import { buildCreativeImage, loadRecentImageLedger } from "../_shared/social/designer/creativeImagePrompt.ts";
import { adModeOn, buildAdImage, loadAdReferences } from "../_shared/social/designer/adCreative.ts";
import { withBrandDesign } from "../_shared/social/designer/brandDesign.ts";
import { composerUsage, reserveComposerUse, releaseComposerUse, quotaMessage } from "../_shared/billing/composerQuota.ts";
import { editGptImage, generateGptImage, persistGeneratedImage } from "../_shared/ai/gptImage.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // A reserved plan allowance, given back if the generation fails.
  let reservationId: string | null = null;

  try {
    const { clientAccountId, platforms, topic, tone, wordCount, password, action, content: existingContent } = await req.json();

    if (!clientAccountId) throw new Error("clientAccountId is required");

    const auth = await checkClientOrAdminAuth(req, sb, clientAccountId, password);
    if (!auth.authorized) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // The same grounding the scheduled pipeline uses: verified facts, never-say
    // rules, brand voice and the client's own standing rules.
    const { data: client, error: clientErr } = await sb
      .from("client_accounts")
      .select("id, business_name, industry, website_summary, context_profile, tier, onboarded_at, created_at")
      .eq("id", clientAccountId)
      .single();

    if (clientErr || !client) throw new Error("Client not found");

    const clientName = client.business_name || "the business";
    const platform = pickComposerPlatform(platforms);

    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    // Admins testing on a client's behalf are not metered; a portal client is held to their plan.
    const metered = auth.role !== "admin";

    if (action === "usage") {
      return json({ usage: await composerUsage(sb, client) });
    }

    const kind = action === "image" ? "image" : "text";
    if (metered) {
      const r = await reserveComposerUse(sb, client, kind);
      if (!r.ok) return json({ error: quotaMessage(r.quota), code: "quota_exceeded", usage: await composerUsage(sb, client) }, 429);
      reservationId = r.id;
    }

    if (action === "image") {
      const img = await generateComposerImage(sb, client, platform, String(topic ?? ""), String(existingContent ?? ""));
      return json({ ...img, usage: await composerUsage(sb, client) });
    }

    if (!topic || !String(topic).trim()) throw new Error("topic is required");

    let brandBlock = "";
    try {
      const kit = await getClientBrandKit(sb, clientAccountId);
      const hasVoice = kit.voice.tone_descriptors.length > 0 || !!kit.voice.value_proposition ||
        !!kit.voice.tagline || kit.voice.messaging_pillars.length > 0;
      if (hasVoice) brandBlock = brandKitToPromptBlock(kit);
    } catch (e) { console.error("generate-social-content: brand kit failed (continuing without):", e); }

    let standingRules = "";
    try {
      const claims = (await usableClaimsByClient(sb, [clientAccountId]))[clientAccountId] ?? [];
      if (claims.length) standingRules = claimsToPrompt(claims, 1200);
    } catch (e) { console.error("generate-social-content: claims failed (continuing without):", e); }

    const brandTone = tone ? String(tone).slice(0, 50) : "professional";
    const { system, prompt } = buildComposerPrompt({
      client, platform, topic: String(topic), tone: brandTone, wordCount, brandBlock, standingRules,
    });

    console.log("Generating content for:", clientName, platform, "tone:", brandTone);

    let rawContent = "";
    try {
      rawContent = (await callAI({
        source: "generate-social-content",
        system: `${system}${NO_FABRICATION_GUARDRAIL}`,
        prompt,
        maxTokens: 1024,
      })).trim();
    } catch (aiErr) {
      if (reservationId) { await releaseComposerUse(sb, reservationId); reservationId = null; }
      if (aiErr instanceof AIError && aiErr.status === 429) {
        return new Response(
          JSON.stringify({ error: "Rate limit exceeded. Please try again later." }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (aiErr instanceof AIError && aiErr.status === 402) {
        return new Response(
          JSON.stringify({ error: "Usage limit reached. Please add credits." }),
          { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      throw aiErr;
    }

    // Only a trailing hashtag line is split off; a #word inside a sentence stays in the copy.
    const { content, hashtags } = splitHashtags(rawContent);

    console.log("Generated content length:", content.length, "hashtags:", hashtags.length);

    return new Response(
      JSON.stringify({ content, hashtags, usage: await composerUsage(sb, client) }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: unknown) {
    console.error("Error generating content:", error);
    if (reservationId) await releaseComposerUse(sb, reservationId);
    try {
      await sb.from("automation_alerts").insert({
        alert_type: "function_error",
        severity: "error",
        title: "Error in generate-social-content",
        message: error instanceof Error ? error.message : "Unknown error",
        source: "generate-social-content",
        metadata: {
          function_name: "generate-social-content",
          error_message: error instanceof Error ? error.message : "Unknown error",
          timestamp: new Date().toISOString(),
        },
      });
    } catch (_alertErr) { console.error("Failed to log alert:", _alertErr); }

    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Failed to generate content" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

// Builds the image exactly the way the scheduled pipeline does (sync-fill-missing-images):
// brand design (palette, headline), ad template with the logo and product screens as
// references on Instagram/Facebook, and the client's recent-image history for variety.
// Returns the stored URL plus the concept and style, which the composer saves on the post so
// later images know what this one looked like. Throws a user-safe Error when it cannot.
// deno-lint-ignore no-explicit-any
async function generateComposerImage(sb: any, client: any, platform: string, topic: string, content: string) {
  const openaiKey = Deno.env.get("OPENAI_API_KEY");
  if (!openaiKey) throw new Error("Image generation is not available right now.");
  if (!content.trim()) throw new Error("Write or generate the post first, so the image can match it.");

  const post = { content: content.slice(0, 2000), title: topic.replace(/\s+/g, " ").trim().slice(0, 80), platform };
  const designed = await withBrandDesign(sb, client, post);
  const ad = adModeOn(designed.context_profile) && ["instagram", "facebook"].includes(platform);
  const refs = ad ? await loadAdReferences(sb, client.id) : [];
  const ledger = await loadRecentImageLedger(sb, client.id);
  const adBuilt = ad ? await buildAdImage(designed, post, refs, ledger) : null;
  const useAd = !!adBuilt && !adBuilt.usedFallback;
  const built = useAd ? adBuilt! : await buildCreativeImage(designed, post, ledger);
  const useRefs = useAd ? refs : [];

  // Ad template uses the 4:5 feed canvas; reference pictures go in when there are any.
  const canvas = useAd || useRefs.length ? "instagram" : platform;
  let base64: string;
  if (useRefs.length) {
    try {
      base64 = await editGptImage(openaiKey, built.prompt, canvas, useRefs);
    } catch (e) {
      // One bad reference must not fail the whole request: retry as a plain generation of the same ad brief.
      console.warn(`[composer ad] edit with references failed (${e instanceof Error ? e.message : e}); retrying without them`);
      if (!adBuilt?.fallbackPrompt) throw e;
      base64 = await generateGptImage(openaiKey, adBuilt.fallbackPrompt, canvas);
    }
  } else {
    base64 = await generateGptImage(openaiKey, built.prompt, canvas);
  }
  const imageUrl = await persistGeneratedImage(sb, base64, `social/composer/${client.id}/${crypto.randomUUID()}_${Date.now()}.png`);
  return { imageUrl, imageConcept: built.concept, imageStyleId: built.styleId };
}
