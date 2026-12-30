import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkAdminAuth, isServiceRequest } from "../_shared/core/auth.ts";
import { IMAGE_ELIGIBLE_PLATFORMS, shouldGenerateImage } from "../_shared/social/designer/socialImagePrompt.ts";
import { buildCreativeImage, loadRecentImageLedger, type RecentImage } from "../_shared/social/designer/creativeImagePrompt.ts";
import { buildGptImageEditBody, buildGptImageRequestBody } from "../_shared/ai/gptImage.ts";
import { adModeOn, buildAdImage, loadAdReferences, type AdRef } from "../_shared/social/designer/adCreative.ts";
import { withBrandDesign } from "../_shared/social/designer/brandDesign.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const OPENAI_API = "https://api.openai.com/v1";

// Platforms that ever attach images (kept in sync with the synchronous
// fallbacks in sync-fill-missing-images and postforme-publish-post). Which
// individual posts on the non-instagram platforms actually get one is
// decided per-post by shouldGenerateImage.
const BATCH_PLATFORMS = IMAGE_ELIGIBLE_PLATFORMS;

/** Uploads one JSONL file, creates the batch for that one endpoint, records it and stamps its slots. */
async function submitImageBatch(
  supabase: any,
  openaiKey: string,
  endpoint: "/v1/images/generations" | "/v1/images/edits",
  lines: string[],
  ids: string[],
  allSlots: any[],
): Promise<string> {
  // 1. Upload the batch input file
  const jsonlBlob = new Blob([lines.join("\n")], { type: "application/jsonl" });
  const uploadForm = new FormData();
  uploadForm.append("purpose", "batch");
  uploadForm.append("file", jsonlBlob, "social-images-batch.jsonl");

  const fileRes = await fetch(`${OPENAI_API}/files`, {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey}` },
    body: uploadForm,
    signal: AbortSignal.timeout(60_000),
  });

  if (!fileRes.ok) {
    const errText = await fileRes.text();
    throw new Error(`OpenAI file upload failed (${fileRes.status}): ${errText.slice(0, 300)}`);
  }

  const fileData = await fileRes.json();
  const inputFileId: string = fileData.id;

  // 2. Create the batch job
  const batchRes = await fetch(`${OPENAI_API}/batches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      input_file_id: inputFileId,
      endpoint,
      completion_window: "24h",
      metadata: { source: "generate-social-images-batch", endpoint, item_count: String(ids.length) },
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!batchRes.ok) {
    const errText = await batchRes.text();
    throw new Error(`OpenAI batch creation failed (${batchRes.status}): ${errText.slice(0, 300)}`);
  }

  const batch = await batchRes.json();

  // 3. Record the batch and stamp every included slot with its batch id
  const { error: jobInsertErr } = await supabase.from("image_batch_jobs").insert({
    openai_batch_id: batch.id,
    status: batch.status || "submitted",
    input_file_id: inputFileId,
    item_count: ids.length,
  });
  if (jobInsertErr) {
    // The paid OpenAI batch exists but nothing tracks it: check-image-batches polls
    // image_batch_jobs rows, and the slots would be un-stamped and submitted AGAIN next
    // run (double spend, orphaned results). Cancel the batch to stop the spend and fail
    // loudly; the slots stay un-stamped so the next run starts clean.
    let cancelNote = "cancelled";
    try {
      const cancelRes = await fetch(`${OPENAI_API}/batches/${batch.id}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${openaiKey}` },
        signal: AbortSignal.timeout(30_000),
      });
      if (!cancelRes.ok) cancelNote = `cancel FAILED (${cancelRes.status}), cancel it by hand`;
    } catch (e) {
      cancelNote = `cancel FAILED (${e instanceof Error ? e.message : String(e)}), cancel it by hand`;
    }
    throw new Error(`Could not record image batch ${batch.id} (${jobInsertErr.message}); OpenAI batch ${cancelNote}. Slots not stamped.`);
  }

  const stampFailures: string[] = [];
  for (const slot of allSlots) {
    if (!ids.includes(slot.id)) continue;
    // image_batch_status intentionally left unset here -- check-image-batches
    // treats "no status yet" and "any non-terminal status" the same way
    // (still pending), only "completed"/"failed" mean done.
    const { error: stampErr } = await supabase
      .from("content_calendar")
      .update({
        metadata: {
          ...((slot as any).metadata || {}),
          image_batch_id: batch.id,
        },
      })
      .eq("id", slot.id);
    if (stampErr) stampFailures.push(`${slot.id}: ${stampErr.message}`);
  }
  if (stampFailures.length > 0) {
    // The batch is tracked and will land, but these slots are not marked as part of it, so
    // the next run would pay to generate their images again.
    console.error(`Image batch ${batch.id}: ${stampFailures.length} slot stamp(s) failed:`, stampFailures);
    try {
      await supabase.from("automation_alerts").insert({
        alert_type: "data_error",
        severity: "error",
        title: "Image batch slots not stamped (risk of double spend)",
        message: `Batch ${batch.id}: ${stampFailures.length} slot(s) could not be marked; they may be submitted again. ${stampFailures.slice(0, 3).join("; ")}`,
        source: "generate-social-images-batch",
        metadata: { batch_id: batch.id, failures: stampFailures.slice(0, 10) },
      });
    } catch { /* best-effort */ }
  }

  console.log(`Submitted image batch ${batch.id} (${endpoint}) with ${ids.length} items`);
  return batch.id;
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

    const bearer = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const isServer = isServiceRequest(req);
    if (!isServer) {
      const auth = await checkAdminAuth(req, supabase, body.password);
      if (!auth.authorized) return json({ error: "Unauthorized" }, 401);
    }

    if (!openaiKey) {
      return json({ error: "OPENAI_API_KEY is not configured. Add it via: supabase secrets set OPENAI_API_KEY=sk-..." }, 503);
    }

    // Only generate images for content actually sitting in (or headed to)
    // the client's approval queue -- not just any content_calendar row
    // missing an image. Plenty of older rows predate content_id ever being
    // linked and have no approval tied to them at all; generating images
    // for those wastes the batch on posts the client will never see.
    const { data: linkedApprovals, error: apprErr } = await supabase
      .from("content_approvals")
      .select("content_id")
      .in("platform", BATCH_PLATFORMS)
      .not("content_id", "is", null);

    if (apprErr) throw new Error(`Failed to fetch approvals needing images: ${apprErr.message}`);

    const approvalContentIds = [...new Set((linkedApprovals || []).map((a: any) => a.content_id))];

    if (approvalContentIds.length === 0) {
      return json({ submitted: 0, message: "No approvals need images" });
    }

    // Kept small (not OpenAI's 50k/batch limit) because check-image-batches
    // can only safely apply a handful of results per invocation on this
    // runtime (see its MAX_APPLY_PER_RUN comment) -- a small, frequent batch
    // drains fast; a huge one takes many hours to fully apply.
    const { data: slots, error: fetchErr } = await supabase
      .from("content_calendar")
      .select("id, client_account_id, title, content, platform, metadata")
      .in("content_id", approvalContentIds)
      .is("metadata->>image_url", null)
      .is("metadata->>image_batch_id", null)
      .is("metadata->>image_skip", null)
      .limit(20);

    if (fetchErr) throw new Error(`Failed to fetch slots needing images: ${fetchErr.message}`);

    if (!slots || slots.length === 0) {
      return json({ submitted: 0, message: "No slots need images" });
    }

    const clientIds = [...new Set(slots.map((s: any) => s.client_account_id))];
    const { data: clients } = await supabase
      .from("client_accounts")
      .select("id, business_name, industry, context_profile")
      .in("id", clientIds);
    const clientMap = Object.fromEntries((clients || []).map((c: any) => [c.id, c]));

    // Each client's recent images (kept current as this batch is built) so a
    // client's slots don't all come out in the same setting and style.
    const ledgerByClient: Record<string, RecentImage[]> = {};

    // One OpenAI batch can use only one endpoint: plain photos go to /images/generations, ad-template
    // posts (which carry the logo and product screens as references) go to /images/edits.
    const genLines: string[] = [];
    const genIds: string[] = [];
    const editLines: string[] = [];
    const editIds: string[] = [];
    // Reference pictures are inlined as base64, so keep an edits batch small enough for the function's memory.
    const MAX_EDIT_LINES = 6;
    const MAX_REF_BYTES_PER_SLOT = 5_000_000;
    const refsByClient: Record<string, AdRef[]> = {};

    for (const slot of slots) {
      if (!slot.metadata?.image_required && !shouldGenerateImage(slot.platform, slot.id)) {
        // Skip stamped permanently so this alternating pick stays stable --
        // otherwise it'd re-enter every future run's candidate pool.
        await supabase
          .from("content_calendar")
          .update({ metadata: { ...((slot as any).metadata || {}), image_skip: true } })
          .eq("id", slot.id);
        continue;
      }

      const client = clientMap[slot.client_account_id];
      if (!client) continue;

      // Reuse a concept saved by an earlier run (a failed batch submit leaves
      // slots unstamped and they come back next run); save a new one so the
      // next retry skips the LLM call.
      const meta = ((slot as any).metadata || {}) as Record<string, unknown>;
      const stored = typeof meta.image_concept === "string" && meta.image_concept
        ? { concept: meta.image_concept as string, styleId: (meta.image_style_id as string | undefined) ?? null }
        : undefined;
      const ledger = (ledgerByClient[slot.client_account_id] ??= await loadRecentImageLedger(supabase, slot.client_account_id, slot.id));
      const slotPost = { content: slot.content || "", title: slot.title, platform: slot.platform };
      const designed = await withBrandDesign(supabase, client, slotPost);

      const adSlot = adModeOn(designed.context_profile as any) && ["instagram", "facebook"].includes(slot.platform);
      if (adSlot && editLines.length >= MAX_EDIT_LINES) continue; // next run picks it up
      let adRefs: AdRef[] = [];
      if (adSlot) {
        adRefs = (refsByClient[client.id] ??= await loadAdReferences(supabase, client.id));
        // Logo first, then screens, until the per-slot byte budget is used up.
        let used = 0;
        adRefs = adRefs.filter((r) => (used += r.bytes.length) <= MAX_REF_BYTES_PER_SLOT);
      }
      const adBuilt = adSlot ? await buildAdImage(designed, slotPost, adRefs, ledger, stored?.styleId === "ad_template" ? stored.concept : undefined) : null;
      const useAd = !!adBuilt && !adBuilt.usedFallback;
      const built = useAd ? adBuilt! : await buildCreativeImage(designed, slotPost, ledger, stored?.styleId === "ad_template" ? undefined : stored);
      if (built.concept) ledger.unshift({ styleId: built.styleId, concept: built.concept });
      if (built.concept && (built.concept !== meta.image_concept || built.styleId !== meta.image_style_id)) {
        const newMeta = { ...meta, image_concept: built.concept, image_style_id: built.styleId };
        (slot as any).metadata = newMeta; // the batch-id stamp below spreads this
        await supabase.from("content_calendar").update({ metadata: newMeta }).eq("id", slot.id);
      }

      if (useAd && adRefs.length) {
        editLines.push(JSON.stringify({
          custom_id: slot.id,
          method: "POST",
          url: "/v1/images/edits",
          // Ad creatives use the 4:5 feed canvas on Instagram and Facebook.
          body: buildGptImageEditBody(built.prompt, "instagram", adRefs),
        }));
        editIds.push(slot.id);
      } else {
        genLines.push(JSON.stringify({
          custom_id: slot.id,
          method: "POST",
          url: "/v1/images/generations",
          // With no reference to attach the ad brief is a plain generation, still on the ad canvas.
          body: buildGptImageRequestBody(built.prompt, useAd ? "instagram" : slot.platform),
        }));
        genIds.push(slot.id);
      }
    }

    if (genLines.length === 0 && editLines.length === 0) {
      return json({ submitted: 0, message: "No eligible slots (no matching client found)" });
    }

    const batches: Record<string, string> = {};
    if (genLines.length) batches.generations = await submitImageBatch(supabase, openaiKey, "/v1/images/generations", genLines, genIds, slots);
    if (editLines.length) batches.edits = await submitImageBatch(supabase, openaiKey, "/v1/images/edits", editLines, editIds, slots);
    return json({ submitted: genIds.length + editIds.length, generations: genIds.length, edits: editIds.length, batches });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("generate-social-images-batch error:", msg);

    try {
      await supabase.from("automation_alerts").insert({
        alert_type: "function_error",
        severity: "error",
        title: "generate-social-images-batch failed",
        message: msg,
        source: "generate-social-images-batch",
        metadata: { timestamp: new Date().toISOString() },
      });
    } catch { /* best-effort */ }

    return json({ error: msg }, 500);
  }
});
