import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkClientOrAdminAuth } from "../_shared/core/auth.ts";
import {
  canRemoveImage,
  checkCaption,
  checkSchedule,
  CLIENT_EDITABLE_PLATFORMS,
  CLIENT_EDITABLE_STATUSES,
} from "../_shared/social/publisher/clientPostEdit.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Lets a client change a post they already approved, before it goes out:
//   edit        -> new caption and/or drop the image
//   reschedule  -> new date/time
//   post_now    -> publish immediately
// content_calendar has no client write policy, so this is the only way in. It
// only touches rows still "scheduled": once the publisher has claimed a row
// (processing) or it is live, the post is out of the client's hands.
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const { calendar_id: calendarId, action } = body as { calendar_id?: string; action?: string };
    if (!calendarId || !["edit", "reschedule", "post_now"].includes(action ?? "")) {
      return json({ error: "calendar_id and a valid action are required" }, 400);
    }

    const { data: row } = await supabase
      .from("content_calendar")
      .select("id, client_account_id, platform, status, content, title, scheduled_for, metadata")
      .eq("id", calendarId)
      .maybeSingle();
    if (!row) return json({ error: "Post not found" }, 404);

    // Same 401 for "no such post" vs "not yours" would leak nothing either way,
    // but the row lookup above is by id only, so authorise against its owner.
    const auth = await checkClientOrAdminAuth(req, supabase, row.client_account_id, body.password);
    if (!auth.authorized) return json({ error: "Unauthorized" }, 401);

    if (!(CLIENT_EDITABLE_PLATFORMS as readonly string[]).includes(row.platform ?? "")) {
      return json({ error: "Only social posts can be changed here." }, 422);
    }
    if (!(CLIENT_EDITABLE_STATUSES as readonly string[]).includes(row.status)) {
      const why = row.status === "published" ? "It's already published." : row.status === "processing" ? "It's being sent right now." : "It can't be changed in its current state.";
      return json({ error: why }, 409);
    }

    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const nowIso = new Date().toISOString();
    const who = auth.userId ?? "admin";
    const approvalId = typeof meta.content_approval_id === "string" ? meta.content_approval_id : null;

    // Conditional on still-scheduled so a publish that starts between the read
    // above and this write wins instead of being clobbered.
    const apply = async (patch: Record<string, unknown>) => {
      const { data, error } = await supabase
        .from("content_calendar")
        .update({ ...patch, updated_at: nowIso })
        .eq("id", calendarId)
        .eq("status", "scheduled")
        .select("id");
      if (error) throw new Error(error.message);
      return Array.isArray(data) && data.length > 0;
    };
    const tooLate = () => json({ error: "This post just started sending, so it can't be changed." }, 409);

    const log = (title: string, description: string) =>
      supabase.from("activity_feed").insert({
        client_account_id: row.client_account_id,
        activity_type: "content_updated",
        title,
        description,
        icon: "pencil",
        metadata: { calendar_id: calendarId, action, by: who },
      });

    if (action === "edit") {
      const removeImage = body.remove_image === true;
      const hasText = typeof body.content === "string";
      if (!hasText && !removeImage) return json({ error: "Nothing to change." }, 400);

      const patch: Record<string, unknown> = {};
      const nextMeta: Record<string, unknown> = { ...meta };

      if (hasText) {
        const check = checkCaption(row.platform!, body.content);
        if (!check.ok) return json({ error: check.error }, 422);
        if (check.content !== (row.content ?? "").trim()) {
          patch.content = check.content;
          // Keep the first AI-written version so an admin can see what changed.
          if (!meta.original_content) nextMeta.original_content = row.content;
          nextMeta.client_edited_at = nowIso;
        }
      }

      if (removeImage && meta.image_url) {
        if (!canRemoveImage(row.platform!)) return json({ error: "Instagram posts need an image, so it can't be removed." }, 422);
        delete nextMeta.image_url;
        delete nextMeta.image_batch_id;
        delete nextMeta.image_batch_status;
        // Stop the image fill jobs from generating a replacement.
        nextMeta.image_skip = true;
        nextMeta.client_removed_image_at = nowIso;
      }

      if (!("content" in patch) && nextMeta.image_skip === meta.image_skip && nextMeta.image_url === meta.image_url) {
        return json({ success: true, unchanged: true });
      }
      patch.metadata = nextMeta;
      if (!(await apply(patch))) return tooLate();

      // The approvals screen renders from content_approvals, not the calendar,
      // so it must carry the new caption too or it would keep showing the old one.
      if (typeof patch.content === "string" && approvalId) {
        await supabase.from("content_approvals")
          .update({ full_content: patch.content, content_preview: (patch.content as string).slice(0, 300) })
          .eq("id", approvalId);
      }
      await log(`Post edited: ${row.title}`, "The client changed an approved post before it went out.");
      return json({ success: true });
    }

    if (action === "reschedule") {
      const check = checkSchedule(body.scheduled_for);
      if (!check.ok) return json({ error: check.error }, 422);
      if (!(await apply({ scheduled_for: check.iso, metadata: { ...meta, rescheduled_at: nowIso } }))) return tooLate();
      if (approvalId) await supabase.from("content_approvals").update({ scheduled_for: check.iso }).eq("id", approvalId);
      await log(`Post rescheduled: ${row.title}`, `Moved to ${check.iso}.`);
      return json({ success: true, scheduled_for: check.iso });
    }

    // post_now: a paused/inactive client's content must not go out, same rule as the cron.
    const { data: acct } = await supabase.from("client_accounts").select("status").eq("id", row.client_account_id).maybeSingle();
    if (acct && acct.status !== "active") return json({ error: "Your account is paused, so posts can't be published right now." }, 409);

    if (!(await apply({ scheduled_for: nowIso, metadata: { ...meta, rescheduled_at: nowIso, posted_now_by: who } }))) return tooLate();
    if (approvalId) await supabase.from("content_approvals").update({ scheduled_for: nowIso }).eq("id", approvalId);

    // postforme-publish-post owns the atomic scheduled -> processing claim, so
    // a cron run racing this call can't send the post twice.
    const pub = await supabase.functions.invoke("postforme-publish-post", { body: { contentCalendarId: calendarId } });
    const result = pub.data as { success?: boolean; skipped?: boolean; error?: string } | null;
    if (pub.error || (result && result.success === false)) {
      // The publisher has already re-queued or failed the row and alerted; the
      // cron will retry a retryable failure.
      return json({ success: false, error: result?.error || "We couldn't publish it just now. We'll retry shortly or let you know." }, 502);
    }
    await log(`Post published now: ${row.title}`, "The client published an approved post immediately.");
    return json({ success: true, published: !result?.skipped });
  } catch (e) {
    console.error("client-update-post:", e);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
});
