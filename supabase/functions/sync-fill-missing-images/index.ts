import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { IMAGE_ELIGIBLE_PLATFORMS, shouldGenerateImage } from "../_shared/social/designer/socialImagePrompt.ts";
import { buildCreativeImage, loadRecentImageLedger, type RecentImage } from "../_shared/social/designer/creativeImagePrompt.ts";
import { editGptImage, generateGptImage, persistGeneratedImage } from "../_shared/ai/gptImage.ts";
import { adModeOn, buildAdImage, loadAdReferences } from "../_shared/social/designer/adCreative.ts";
import { checkPipelineAuth } from "../_shared/core/auth.ts";
import { withBrandDesign } from "../_shared/social/designer/brandDesign.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Platforms that attach images today (kept in sync with
// postforme-publish-post's fallback and generate-social-images-batch). Which
// individual non-instagram posts actually get one is decided per-post by
// shouldGenerateImage.
const TARGET_PLATFORMS = IMAGE_ELIGIBLE_PLATFORMS;

// Fallback for slots the OpenAI Batch API path (generate-social-images-batch
// + check-image-batches, submitted daily from fill-scheduled-content) hasn't
// covered. Only fires for a slot when the batch attempt isn't going to save
// it in time -- see isFallbackEligible -- so the cheaper batch path (~50%
// less expensive) gets its full window instead of every slot racing straight
// to this synchronous, slightly pricier path. This is the same per-image
// call generate-social-image already makes elsewhere (postforme-publish-post's
// last-resort fallback, the admin Social Media Posts panel).
// 1 image takes ~50s on gpt-image-2 and the cron's pg_net timeout is 60s, so a
// larger cap makes the whole request time out before anything is saved.
const MAX_PER_RUN = 1;
// Cap for an admin-triggered, single-client, forced run (see client_id/force
// below) -- higher than the cron's MAX_PER_RUN since it's bounded to one
// client's backlog instead of racing every client's slots for a shared quota.
const ADMIN_MAX_PER_RUN = 20;
// How long a batch-covered slot is left alone before this fallback overrides
// it regardless of batch status -- a hard guarantee that no post ever goes
// out with no image, even if OpenAI's batch is still "in_progress" this late.
const URGENT_WINDOW_MS = 4 * 60 * 60 * 1000;
// Candidate pool fetched before the eligibility filter below narrows it down
// to MAX_PER_RUN -- most batch-covered slots will be filtered back out, so
// this needs enough headroom that a run doesn't go empty while a real
// fallback candidate sits just past the query's limit.
const CANDIDATE_POOL_SIZE = 50;
// A slot whose image generation fails is retried every cycle. Stop after this
// many failures so a persistent problem (no OpenAI credit, a rejected prompt)
// doesn't loop forever; an admin-triggered run (client_id) ignores the cap.
const MAX_IMAGE_ATTEMPTS = 3;

function isFallbackEligible(slot: { metadata: unknown; scheduled_for: string | null }): boolean {
  const meta = (slot.metadata as Record<string, unknown>) || {};
  if (!meta.image_batch_id) return true; // never entered a batch -- don't wait on one
  if (meta.image_batch_status === "failed") return true; // this slot's batch attempt failed
  if (slot.scheduled_for && new Date(slot.scheduled_for).getTime() - Date.now() <= URGENT_WINDOW_MS) return true; // deadline safety net
  return false; // still within the batch's window -- leave it alone
}

async function generateAndPersistImage(supabase: any, openaiKey: string, prompt: string, contentCalendarId: string, platform: string, refs: any[] = [], fallbackPrompt?: string, adCanvas = false): Promise<string> {
  // Ad template: facebook posts use the 4:5 feed canvas too, and reference pictures (logo, product screens) go in when there are any.
  const canvas = adCanvas || refs.length ? "instagram" : platform;
  let base64: string;
  if (refs.length) {
    try {
      base64 = await editGptImage(openaiKey, prompt, canvas, refs);
    } catch (e) {
      // One bad reference (corrupt, unsupported, moderated) must not strand the post three times in a row:
      // retry once as a plain generation with the same ad brief minus the references.
      console.warn(`[ad] edit with references failed (${e instanceof Error ? e.message : e}); retrying without them`);
      if (!fallbackPrompt) throw e;
      base64 = await generateGptImage(openaiKey, fallbackPrompt, canvas);
    }
  } else {
    base64 = await generateGptImage(openaiKey, prompt, canvas);
  }
  const fileName = `social/sync/${contentCalendarId}_${Date.now()}.png`;
  return persistGeneratedImage(supabase, base64, fileName);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const openaiKey = Deno.env.get("OPENAI_API_KEY");

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    const body = await req.json().catch(() => ({}));
    const clientId: string | undefined = body.client_id;
    // Explicit admin action ("generate images now" for one client) --
    // bypasses the batch-window wait since there's no cron cadence to
    // protect here, just this one client's backlog.
    const force: boolean = !!body.force;

    // Cron (x-internal-secret), other functions (service key) or an admin.
    // Previously ungated when called without client_id -> anyone with the
    // public anon key could trigger paid image generation.
    if (!(await checkPipelineAuth(req, supabase, body.password))) {
      return json({ error: "Unauthorized" }, 401);
    }

    if (!openaiKey) {
      return json({ error: "OPENAI_API_KEY is not configured" }, 503);
    }

    // Preview: design one post's image exactly as production would (brand palette and headline included),
    // save the picture to storage and return it, without touching the post. For checking the look.
    if (typeof body.preview_post_id === "string") {
      const { data: post } = await supabase.from("content_calendar").select("id, client_account_id, title, content, platform").eq("id", body.preview_post_id).single();
      if (!post) return json({ error: "post not found" }, 404);
      if (!TARGET_PLATFORMS.includes(post.platform)) return json({ error: `no images for ${post.platform}` }, 400);
      const { data: c } = await supabase.from("client_accounts").select("id, business_name, industry, context_profile").eq("id", post.client_account_id).single();
      if (!c) return json({ error: "client not found" }, 404);
      const p = { content: post.content || "", title: post.title, platform: post.platform };
      const designed = await withBrandDesign(supabase, c, p);
      const ad = adModeOn(designed.context_profile as any) && ["instagram", "facebook"].includes(post.platform);
      const refs = ad ? await loadAdReferences(supabase, c.id) : [];
      const ledger = await loadRecentImageLedger(supabase, c.id, post.id);
      const adBuilt = ad ? await buildAdImage(designed, p, refs, ledger) : null;
      const built = adBuilt && !adBuilt.usedFallback ? adBuilt : await buildCreativeImage(designed, p, ledger);
      const useRefs = adBuilt && !adBuilt.usedFallback ? refs : [];
      const useAdPreview = !!adBuilt && !adBuilt.usedFallback;
      const url = await generateAndPersistImage(supabase, openaiKey, built.prompt, `preview/${post.id}`, post.platform, useRefs, useAdPreview ? adBuilt!.fallbackPrompt : undefined, useAdPreview);
      return json({ preview: true, url, headline: (designed.context_profile as any)?.brand_design?.headline ?? null, style: built.styleId, concept: built.concept, references: useRefs.map((r: any) => r.name), prompt: built.prompt });
    }

    // Only content actually sitting in a client's approval queue -- same
    // targeting as generate-social-images-batch, so no cycles spent on
    // orphaned content_calendar rows nobody will ever see.
    let approvalsQuery = supabase
      .from("content_approvals")
      .select("content_id, status")
      .in("platform", TARGET_PLATFORMS)
      .not("content_id", "is", null);
    if (clientId) approvalsQuery = approvalsQuery.eq("client_account_id", clientId);

    const { data: linkedApprovals, error: apprErr } = await approvalsQuery;

    if (apprErr) throw new Error(`Failed to fetch approvals needing images: ${apprErr.message}`);

    const approvalContentIds = [...new Set((linkedApprovals || []).map((a: any) => a.content_id))];
    // Posts still waiting on the client must have their image BEFORE review, so
    // they skip the batch window below; the client can't judge a post without it.
    const pendingContentIds = new Set((linkedApprovals || []).filter((a: any) => a.status === "pending").map((a: any) => a.content_id));
    if (approvalContentIds.length === 0) {
      return json({ filled: 0, message: "No approvals need images" });
    }

    let candidatesQuery = supabase
      .from("content_calendar")
      .select("id, client_account_id, content_id, title, content, platform, metadata, scheduled_for")
      .in("content_id", approvalContentIds)
      .is("metadata->>image_url", null)
      .is("metadata->>image_skip", null)
      .limit(clientId ? ADMIN_MAX_PER_RUN : CANDIDATE_POOL_SIZE);
    if (clientId) candidatesQuery = candidatesQuery.eq("client_account_id", clientId);
    else candidatesQuery = candidatesQuery.or(`metadata->>image_attempts.is.null,metadata->>image_attempts.lt.${MAX_IMAGE_ATTEMPTS}`);

    const { data: candidates, error: fetchErr } = await candidatesQuery;

    if (fetchErr) throw new Error(`Failed to fetch slots needing images: ${fetchErr.message}`);

    if (!candidates || candidates.length === 0) {
      return json({ filled: 0, message: "No slots need images" });
    }

    // Skip stamped permanently for posts this alternating pick excludes --
    // otherwise they'd re-enter every future run's candidate pool.
    const imageEligible = [];
    for (const c of candidates as any[]) {
      // A client's image feedback always gets a fresh image, even on a post the
      // alternating pick would otherwise leave bare.
      if (c.metadata?.image_feedback || c.metadata?.image_required || shouldGenerateImage(c.platform, c.id)) {
        imageEligible.push(c);
      } else {
        await supabase
          .from("content_calendar")
          .update({ metadata: { ...(c.metadata || {}), image_skip: true } })
          .eq("id", c.id);
      }
    }

    const runCap = clientId ? ADMIN_MAX_PER_RUN : MAX_PER_RUN;
    const slots = (force ? imageEligible : imageEligible.filter((s: any) => pendingContentIds.has(s.content_id) || isFallbackEligible(s))).slice(0, runCap);

    if (slots.length === 0) {
      return json({ filled: 0, message: "No slots need fallback yet (batch still within its window)" });
    }

    const clientIds = [...new Set(slots.map((s: any) => s.client_account_id))];
    const { data: clients } = await supabase
      .from("client_accounts")
      .select("id, business_name, industry, context_profile")
      .eq("status", "active") // paused/cancelled clients get no image spend
      .in("id", clientIds);
    const clientMap = Object.fromEntries((clients || []).map((c: any) => [c.id, c]));

    // Each client's recent images, so consecutive posts rotate style and subject
    // instead of repeating one look. Kept up to date as this run fills slots.
    const ledgerByClient: Record<string, RecentImage[]> = {};

    let filled = 0;
    const failures: { id: string; error: string }[] = [];

    for (const slot of slots) {
      const client = clientMap[slot.client_account_id];
      if (!client) continue;

      let meta = ((slot as any).metadata || {}) as Record<string, unknown>;
      let countedBeforeCall = false;
      try {
        const imageFeedback = (meta.image_feedback as string | undefined)?.trim();
        const stored = typeof meta.image_concept === "string" && meta.image_concept
          ? { concept: meta.image_concept as string, styleId: (meta.image_style_id as string | undefined) ?? null }
          : undefined;
        // A retry reuses the saved concept. Feedback means the client rejected
        // it, so write a new one that must differ from the old.
        const ledger = (ledgerByClient[slot.client_account_id] ??= await loadRecentImageLedger(supabase, slot.client_account_id, slot.id));
        const recent: RecentImage[] = [...(imageFeedback && stored ? [stored] : []), ...ledger];
        const slotPost = { content: slot.content || "", title: slot.title, platform: slot.platform };
        const designed = await withBrandDesign(supabase, client, slotPost);
        const adSlot = adModeOn(designed.context_profile as any) && ["instagram", "facebook"].includes(slot.platform);
        const adRefs = adSlot ? await loadAdReferences(supabase, client.id) : [];
        const adBuilt = adSlot ? await buildAdImage(designed, slotPost, adRefs, recent, imageFeedback ? undefined : (stored?.styleId === "ad_template" ? stored.concept : undefined)) : null;
        const useAd = !!adBuilt && !adBuilt.usedFallback;
        const built = useAd ? adBuilt! : await buildCreativeImage(designed, slotPost, recent, imageFeedback || stored?.styleId === "ad_template" ? undefined : stored);
        // Save the concept before the paid image call so a failure doesn't lose it.
        if (built.concept && built.concept !== meta.image_concept) {
          meta = { ...meta, image_concept: built.concept, image_style_id: built.styleId };
          await supabase.from("content_calendar").update({ metadata: meta }).eq("id", slot.id);
        }
        const prompt = imageFeedback
          ? `${built.prompt}\nThe client rejected the previous image and asked for this change, which must be followed: "${imageFeedback}"`
          : built.prompt;
        // The ad path is slower (asset downloads, two text calls, an edits call). If the platform kills the
        // function mid-call, the catch below never runs, so count the attempt BEFORE the paid call; it is
        // cleared on success (image_attempts is stripped below) and not double-counted on a caught failure.
        if (useAd) {
          meta = { ...meta, image_attempts: (Number(meta.image_attempts) || 0) + 1 };
          countedBeforeCall = true;
          await supabase.from("content_calendar").update({ metadata: meta }).eq("id", slot.id);
        }
        const imageUrl = await generateAndPersistImage(supabase, openaiKey, prompt, slot.id, slot.platform, useAd ? adRefs : [], useAd ? (built as any).fallbackPrompt : undefined, useAd);

        const { image_feedback: _used, image_attempts: _a, ...keptMeta } = meta;
        await supabase
          .from("content_calendar")
          .update({ metadata: { ...keptMeta, image_url: imageUrl } })
          .eq("id", slot.id);

        if (built.concept) ledger.unshift({ styleId: built.styleId, concept: built.concept });
        filled++;
        console.log(`Filled image for slot ${slot.id} (${slot.platform})`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`Failed to fill image for slot ${slot.id}:`, msg);
        failures.push({ id: slot.id, error: msg });
        const attempts = (Number(meta.image_attempts) || 0) + (countedBeforeCall ? 0 : 1);
        await supabase
          .from("content_calendar")
          .update({ metadata: { ...meta, image_attempts: attempts, image_last_error: msg.slice(0, 200) } })
          .eq("id", slot.id);
        if (attempts === MAX_IMAGE_ATTEMPTS) {
          try {
            await supabase.from("automation_alerts").insert({
              alert_type: "function_error",
              severity: "error",
              title: "Image generation gave up on a post",
              message: `Slot ${slot.id} failed ${attempts} times: ${msg.slice(0, 200)}`,
              source: "sync-fill-missing-images",
              metadata: { slot_id: slot.id, client_account_id: slot.client_account_id },
            });
          } catch { /* best-effort */ }
        }
      }
    }

    return json({ filled, attempted: slots.length, failures });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("sync-fill-missing-images error:", msg);

    try {
      await supabase.from("automation_alerts").insert({
        alert_type: "function_error",
        severity: "error",
        title: "sync-fill-missing-images failed",
        message: msg,
        source: "sync-fill-missing-images",
        metadata: { timestamp: new Date().toISOString() },
      });
    } catch { /* best-effort */ }

    return json({ error: msg }, 500);
  }
});
