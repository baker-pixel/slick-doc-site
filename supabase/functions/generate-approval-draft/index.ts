import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { isServiceRequest } from "../_shared/core/auth.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/core/http.ts";
import { callAI, NO_FABRICATION_GUARDRAIL } from "../_shared/ai/ai.ts";
import { getClientBrandKit, brandKitToPromptBlock } from "../_shared/client/brandKit.ts";
import { checkFrontLoaded, frontLoadedRequirements, frontLoadedRetryNote, isFrontLoadedPlatform, stripInDepthLabel, type FrontLoadedPlatform } from "../_shared/seo/frontLoaded.ts";

const PLATFORM_LABEL: Record<FrontLoadedPlatform, string> = { linkedin: "LinkedIn", facebook: "Facebook", instagram: "Instagram" };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// An approval row alone has no image and no calendar date: images and publishing live on a
// content_calendar slot linked to a generated_content record, so create both, as
// fill-scheduled-content does for regular posts.
async function attachPost(
  supabase: any,
  p: { approvalId: string; clientId: string; platform: string; title: string; content: string },
) {
  const scheduledFor = new Date().toISOString(); // approving publishes right away, as before

  const { data: slot, error: slotErr } = await supabase.from("content_calendar").insert({
    client_account_id: p.clientId,
    content_type: "social_post",
    platform: p.platform,
    title: p.title,
    content: p.content,
    status: "draft",
    client_approved: false,
    scheduled_for: scheduledFor,
    metadata: { source: "generate-approval-draft", ai_draft_generated: true, image_required: true },
  }).select("id").single();
  if (slotErr) throw new Error(`content_calendar insert failed: ${slotErr.message}`);

  const { data: record, error: recordErr } = await supabase.from("generated_content").insert({
    client_id: p.clientId,
    content_type: "social_post",
    title: p.title,
    content: p.content,
    status: "approved",
    metadata: { source: "generate-approval-draft", content_calendar_slot_id: slot.id, platform: p.platform, scheduled_for: scheduledFor },
  }).select("id").single();

  const linkErr = recordErr
    ?? (await supabase.from("content_calendar").update({ content_id: record.id }).eq("id", slot.id)).error
    ?? (await supabase.from("content_approvals").update({ content_id: record.id, scheduled_for: scheduledFor }).eq("id", p.approvalId)).error;
  if (linkErr) {
    await supabase.from("content_calendar").delete().eq("id", slot.id);
    if (record) await supabase.from("generated_content").delete().eq("id", record.id);
    throw new Error(`linking intro post failed: ${linkErr.message}`);
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  try {
    if (!isServiceRequest(req)) {
      return json({ error: "Unauthorized" }, 401);
    }

    const { client_id, workflow_id, step_id } = await req.json();
    if (!client_id) return json({ error: "client_id required" }, 400);

    // Repair drafts that were saved without a calendar slot (they never got an image).
    const { data: unlinked, error: unlinkedErr } = await supabase
      .from("content_approvals")
      .select("id, platform, title, full_content")
      .eq("client_account_id", client_id)
      .eq("status", "pending")
      .like("title", "Introductory%")
      .is("content_id", null);
    if (unlinkedErr) throw new Error(unlinkedErr.message);
    for (const a of unlinked ?? []) {
      await attachPost(supabase, { approvalId: a.id, clientId: client_id, platform: a.platform, title: a.title, content: a.full_content });
    }

    // A client who has already approved a post has done this step: the step only
    // completed on an approval made while it was unlocked, so earlier ones never counted.
    const { count: approvedCount, error: countErr } = await supabase
      .from("content_approvals")
      .select("id", { count: "exact", head: true })
      .eq("client_account_id", client_id)
      .eq("status", "approved");
    if (countErr) throw new Error(countErr.message);
    if (approvedCount && step_id) {
      const { data: step, error: stepErr } = await supabase
        .from("workflow_steps")
        .update({ status: "completed", completed_at: new Date().toISOString() })
        .eq("id", step_id)
        .eq("status", "pending")
        .select("step_number")
        .maybeSingle();
      if (stepErr) throw new Error(stepErr.message);
      if (step) {
        const { error: advanceErr } = await supabase.functions.invoke("advance-workflow", {
          body: { workflow_id, completed_step_number: step.step_number, client_id },
        });
        if (advanceErr) throw new Error(`advance-workflow failed: ${advanceErr.message}`);
      }
      return json({ success: true, skipped: true, reason: "already_approved", repaired: unlinked?.length ?? 0 });
    }

    // The introductory post is only drafted for platforms the client has actually
    // connected (client_postforme_accounts.status = connected, the same source
    // auto-schedule-content uses). It used to be hardcoded to LinkedIn, so a
    // Facebook-only client (Hey Girl Hey) got a LinkedIn draft that could never publish.
    const { data: connectedRows } = await supabase
      .from("client_postforme_accounts")
      .select("platform")
      .eq("client_id", client_id)
      .eq("status", "connected");
    const connected = [...new Set((connectedRows ?? []).map((r: { platform: string }) => r.platform))]
      .filter(isFrontLoadedPlatform);

    if (connected.length === 0) {
      console.log(`No connected social platform for client ${client_id}, skipping introductory draft`);
      await supabase.from("automation_alerts").insert({
        alert_type: "info",
        severity: "info",
        title: "Introductory post skipped: no connected platform",
        message: "No Facebook, Instagram or LinkedIn account is connected, so no introductory post was drafted. Connect an account and re-run generate-approval-draft.",
        source: "generate-approval-draft",
        source_id: client_id,
        metadata: { client_id, workflow_id, step_id },
      }).then(undefined, () => {});
      return json({ success: true, skipped: true, reason: "no_connected_platform" });
    }

    // Skip platforms that already have a pending approval ("pending" is the one
    // canonical awaiting-client status across the pipeline -- the client UI only
    // renders Approve buttons for it and send-approval-reminders only nudges on it).
    const { data: existingRows } = await supabase
      .from("content_approvals")
      .select("platform")
      .eq("client_account_id", client_id)
      .eq("status", "pending")
      // Only an existing INTRODUCTORY draft counts. Regular scheduled posts are
      // also "pending" and must not make the intro get skipped.
      .like("title", "Introductory%");
    const alreadyPending = new Set((existingRows ?? []).map((r: { platform: string | null }) => r.platform));
    const platforms = connected.filter((p) => !alreadyPending.has(p));
    if (platforms.length === 0) {
      console.log(`Approval drafts already exist for client ${client_id}, skipping`);
      return json({ success: true, skipped: true });
    }

    // Fetch client data. Note: `tone` (a plain column) used to be read here
    // instead of context_profile.tone -- a different, stale duplicate of the
    // same concept that fill-scheduled-content and the rest of the pipeline
    // actually use. Dropped in favor of the shared brand kit below.
    const { data: client, error: clientErr } = await supabase
      .from("client_accounts")
      .select("business_name, industry, website_summary, website_url, context_profile")
      .eq("id", client_id)
      .single();

    if (clientErr || !client) return json({ error: "Client not found" }, 404);

    // Same brand kit source run-automation and fill-scheduled-content use --
    // this used to hand-roll a thinner brand_assets query here (headline/
    // description/colors only, no voice/pillars/differentiators/"never say").
    const kit = await getClientBrandKit(supabase, client_id);
    const brandBlock = brandKitToPromptBlock(kit);
    const fallbackTone = (client.context_profile as { tone?: string } | null)?.tone;

    // Build prompt context
    const businessContext = [
      `Business: ${client.business_name}`,
      client.industry ? `Industry: ${client.industry}` : null,
      client.website_summary ? `About: ${client.website_summary}` : null,
      brandBlock,
      // Only relevant if the brand kit above found no confirmed voice info.
      !kit.voice.tone_descriptors.length && fallbackTone ? `Brand tone preference: ${fallbackTone}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    for (const platform of platforms) {
      // No canned fallback copy: this is the client's FIRST impression and
      // approving it queues it for publishing, so a generic "Excited to share
      // what we've been building at X!" post (which asserts things we never
      // checked) is worse than a short delay. Throwing here returns non-2xx so
      // process-agent-jobs retries and, if it keeps failing, dead-letters with
      // an alert an admin can act on.
      const generate = async (platform: FrontLoadedPlatform, retryNote = ""): Promise<string> => (await callAI({
        source: "generate-approval-draft",
        system:
          `You are an expert marketing copywriter. Write a single ${PLATFORM_LABEL[platform]} post for the business described. The post should be professional and engaging.\n\n${frontLoadedRequirements(platform)}\n\nReturn ONLY the post text — no commentary, no subject line, no title.${NO_FABRICATION_GUARDRAIL}`,
        prompt: `Write a compelling ${PLATFORM_LABEL[platform]} post introducing this business to potential customers.\n\n${businessContext}${retryNote}`,
        maxTokens: 500,
      })).trim();
      let postContent = await generate(platform);
      // Front-loaded format: the opening paragraph must be the whole message. One rewrite with the
      // exact problems named; a second miss is kept, since failing here dead-letters the client's
      // first impression and the draft is still reviewed before anything is published.
      const formatCheck = checkFrontLoaded(postContent, platform);
      if (!formatCheck.ok) {
        console.warn(`Front-loaded check failed for ${client_id}: ${formatCheck.problems.join("; ")}`);
        try {
          const retry = await generate(platform, frontLoadedRetryNote(formatCheck.problems));
          if (checkFrontLoaded(retry, platform).problems.length < formatCheck.problems.length) postContent = retry;
        } catch (e) {
          console.warn("Front-loaded retry failed, keeping first draft:", e instanceof Error ? e.message : e);
        }
      }
      postContent = stripInDepthLabel(postContent);
      if (postContent.length < 80) {
        throw new Error(`AI returned an unusably short draft (${postContent.length} chars) for client ${client_id} (${platform})`);
      }
      const postPreview = postContent.split("\n")[0].substring(0, 200);

      // Insert into content_approvals for client to review
      const { data: approval, error: insertErr } = await supabase.from("content_approvals").insert({
        client_account_id: client_id,
        title: `Introductory ${PLATFORM_LABEL[platform]} Post — ${client.business_name}`,
        content_type: `${platform}_post`,
        platform,
        content_preview: postPreview,
        full_content: postContent,
        status: "pending",
        submitted_at: new Date().toISOString(),
        publish_status: "draft",
      }).select("id").single();

      if (insertErr) {
        console.error("Failed to insert content_approvals:", insertErr.message);
        return json({ error: insertErr.message }, 500);
      }
      await attachPost(supabase, {
        approvalId: approval.id, clientId: client_id, platform,
        title: `Introductory ${PLATFORM_LABEL[platform]} Post — ${client.business_name}`, content: postContent,
      });
    }

    // Log to automation_alerts so admin can see this was generated
    await supabase.from("automation_alerts").insert({
      alert_type: "info",
      severity: "info",
      title: "First content draft generated",
      message: `Auto-generated introductory draft(s) for ${client.business_name} (${platforms.map((p) => PLATFORM_LABEL[p]).join(", ")}) awaiting client approval.`,
      source: "generate-approval-draft",
      source_id: client_id,
      metadata: { client_id, workflow_id, step_id, platforms },
    }).then(undefined, () => {});

    return json({ success: true, platforms });
  } catch (err: any) {
    console.error("generate-approval-draft error:", err);
    return json({ error: err?.message || "Internal error" }, 500);
  }
});
