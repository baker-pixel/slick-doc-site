import { reviewMode } from "../_shared/client/cycleReview.ts";
import { channelBriefLine } from "../_shared/social/strategist/socialBrief.ts";
import type { SocialBrief } from "../_shared/social/strategist/strategist.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { checkPipelineAuth } from "../_shared/core/auth.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/core/http.ts";
import { type ContentFeedbackItem, type ApprovedContentItem } from "../_shared/copy/contentFeedback.ts";
import { critiqueContent, qaNeedsAttention } from "../_shared/copy/contentQa.ts";
import { getSocialPillarDetails } from "../_shared/social/strategist/socialStrategy.ts";
import { filterEngagedClients } from "../_shared/client/engagedClients.ts";
import { toDbContentType } from "../_shared/social/contentTypeMap.ts";
import { isUsableCaption } from "../_shared/social/writer/captionGate.ts";
import { hasBusinessContext } from "../_shared/client/businessContext.ts";
import { collectRecentTopics, pickPillar, RECENT_TOPIC_LIMIT } from "../_shared/social/strategist/topicLedger.ts";
import { extractTopic } from "../_shared/social/writer/topicExtract.ts";
import { collectRecentOpenings, copyViolations, ctaTypeFor, stripTrailingEllipsis, NARRATIVE_PILLAR, openingCollision, openingOf, pickFormat, POST_FORMATS, shouldMentionSeason, type PostFormat } from "../_shared/social/writer/postVariety.ts";
import { planPostAngle, type PostAngle } from "../_shared/social/strategist/postAngle.ts";
import { planAngles, planHistory, takeAngle, type PlannedAngle } from "../_shared/social/strategist/anglePlan.ts";
import { gatherPerformance, learningLines, summariseLearnings, traitPerformance } from "../_shared/social/analyst/performance.ts";
import { claimSlot } from "../_shared/core/claims.ts";
import { usableClaimsByClient, claimsToPrompt } from "../_shared/client/claims.ts";
import { makeBrief } from "../_shared/social/brief.ts";
import { generateContent } from "../_shared/social/writer/writeCaption.ts";
import { buildClientContext, type ClientInfo, type Rotation } from "../_shared/social/writer/prompts.ts";

// Platforms where a QA-passing draft skips the manual admin "send for
// approval" click and goes straight to the client's Approvals tab. Blog,
// email, and other content types stay on manual admin review.
const AUTO_FORWARD_PLATFORMS = new Set(["facebook", "instagram", "twitter", "linkedin"]);


serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  const GROQ_API_KEY = Deno.env.get("GROQ_API_KEY");
  if (!GROQ_API_KEY) {
    return new Response(
      JSON.stringify({ error: "GROQ_API_KEY is not configured" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    if (!(await checkPipelineAuth(req, supabase, body.password))) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const clientId: string | undefined = body.client_id;
    const limit: number = Math.min(body.limit || 10, 50);

    // Fetch placeholder slots. Past-due slots are excluded — there's no
    // point drafting content for a date that already passed; the daily
    // cleanup-expired-draft-content cron deletes them after a 1-day grace.
    let query = supabase
      .from("content_calendar")
      .select("id, client_account_id, cycle_id, title, content_type, platform, scheduled_for, metadata")
      .like("content", "[Auto-generated placeholder%")
      .in("status", ["draft"])
      .eq("client_approved", false)
      .gte("scheduled_for", new Date().toISOString().slice(0, 10))
      .order("scheduled_for", { ascending: true })
      .limit(limit);

    if (clientId) {
      query = query.eq("client_account_id", clientId);
    }

    const { data: slots, error: fetchErr } = await query;
    if (fetchErr) throw new Error(`Failed to fetch placeholder slots: ${fetchErr.message}`);

    if (!slots || slots.length === 0) {
      return new Response(
        JSON.stringify({ processed: 0, message: "No placeholder slots found" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    console.log(`Found ${slots.length} placeholder slots to fill`);

    // Fetch client info — including context_profile and intake status
    const clientIds = [...new Set(slots.map((s: any) => s.client_account_id))];
    const { data: rawClients } = await supabase
      .from("client_accounts")
      .select("id, business_name, tier, industry, website_url, context_profile, intake_completed_at")
      .in("id", clientIds)
      .eq("status", "active");

    // Skip clients whose portal invite was never accepted -- these slots
    // (e.g. from before this gate existed, or created manually) have nobody
    // to review them, so filling them just burns spend on drafts that
    // auto-delete unseen via cleanup-expired-draft-content.
    const clients = await filterEngagedClients(supabase, rawClients ?? []);

    // Alert for any clients missing real business info — content generation is blocked for them.
    // Checks industry + target_audience specifically, not just "context_profile is non-null"
    // (a client could have context_profile = {marketing_goal: "..."} with neither field set).
    const clientsWithoutContext = (clients || []).filter((c: any) => !hasBusinessContext(c));
    for (const c of clientsWithoutContext) {
      console.warn(`Skipping content for ${c.business_name} — missing industry/target audience`);
      await supabase.from("automation_alerts").insert({
        alert_type: "missing_context",
        severity: "warning",
        title: `Content blocked for ${c.business_name} — business info incomplete`,
        message: `${c.business_name} has scheduled content slots but hasn't provided industry/target audience yet. Ask the client to complete "Confirm Business Information" (or Settings → Company Context) so AI content can be generated.`,
        source: "fill-scheduled-content",
        metadata: { client_id: c.id, business_name: c.business_name, timestamp: new Date().toISOString() },
      }).select().maybeSingle(); // fire-and-forget, ignore dupe errors
    }

    // Only process clients with real business info
    const clientMap = Object.fromEntries(
      (clients || [])
        .filter((c: any) => hasBusinessContext(c))
        .map((c: any) => [c.id, c as ClientInfo])
    );

    // Topic ledger: what each client's recent posts were actually ABOUT
    // (metadata.topic, written when a slot is filled) and which pillar each
    // served. Covers drafts awaiting approval too, and reaches back across
    // cycle boundaries, so a new cycle doesn't re-pitch last cycle's topics.
    const { data: recentContent } = await supabase
      .from("content_calendar")
      .select("client_account_id, title, content, metadata")
      .in("client_account_id", clientIds)
      .not("content", "like", "[Auto-generated placeholder%")
      .in("status", ["draft", "scheduled", "published"])
      .order("scheduled_for", { ascending: false })
      .limit(clientIds.length * (RECENT_TOPIC_LIMIT * 2));

    const recentRowsByClient: Record<string, { title: string | null; content?: string | null; metadata: any }[]> = {};
    for (const item of recentContent || []) {
      (recentRowsByClient[item.client_account_id] ??= []).push(item);
    }
    const recentByClient: Record<string, string[]> = {};
    const recentPillarsByClient: Record<string, (string | null)[]> = {};
    // Post shape + opener memory (see _shared/postVariety.ts): the topic ledger
    // alone left every post in the same shape with the same openers.
    const recentFormatsByClient: Record<string, (string | null)[]> = {};
    const recentOpeningsByClient: Record<string, string[]> = {};
    for (const [cid, rows] of Object.entries(recentRowsByClient)) {
      recentByClient[cid] = collectRecentTopics(rows);
      recentPillarsByClient[cid] = rows.slice(0, 24).map((r) => r.metadata?.pillar ?? null);
      recentFormatsByClient[cid] = rows.slice(0, 24).map((r) => r.metadata?.format ?? null);
      recentOpeningsByClient[cid] = collectRecentOpenings(rows, 8);
    }

    // Feedback loop: batch-fetch recent hard-rejection reasons across all
    // clients in this run so drafts stop repeating issues admin/client
    // already flagged. Same table/shape as _shared/copy/contentFeedback.ts's
    // per-client helper, queried in bulk here since we already have all
    // clientIds. "changes_requested" is deliberately excluded -- that
    // feedback goes into auto-revising the flagged post itself (see
    // handle-approval), not into unrelated future drafts.
    const { data: recentFeedbackRows } = await supabase
      .from("generated_content")
      .select("client_id, content_type, title, rejection_reason, metadata")
      .in("client_id", clientIds)
      .in("status", ["rejected"])
      .not("rejection_reason", "is", null)
      .order("updated_at", { ascending: false })
      .limit(clientIds.length * 5);

    const feedbackByClient: Record<string, ContentFeedbackItem[]> = {};
    for (const item of recentFeedbackRows || []) {
      if (!feedbackByClient[item.client_id]) feedbackByClient[item.client_id] = [];
      if (feedbackByClient[item.client_id].length < 5) {
        feedbackByClient[item.client_id].push({
          content_type: item.content_type,
          // The ledger topic says what was rejected; the calendar title is just a slot label.
          title: item.metadata?.topic || item.title,
          reason: item.rejection_reason,
        });
      }
    }

    // Other half of the loop: real examples of content this client has
    // actually approved, so drafts have a positive style/voice/quality
    // reference, not just a list of past mistakes to avoid.
    const { data: recentApprovedRows } = await supabase
      .from("generated_content")
      .select("client_id, content_type, title, content")
      .in("client_id", clientIds)
      .in("status", ["approved", "client_approved", "published"])
      .order("updated_at", { ascending: false })
      .limit(clientIds.length * 3);

    const approvedByClient: Record<string, ApprovedContentItem[]> = {};
    for (const item of recentApprovedRows || []) {
      if (!approvedByClient[item.client_id]) approvedByClient[item.client_id] = [];
      if (approvedByClient[item.client_id].length < 3) {
        approvedByClient[item.client_id].push({
          content_type: item.content_type,
          title: item.title || "Untitled",
          content: item.content,
        });
      }
    }

    // The client's own standing rules and preferences ("never use exclamation marks"), read from claims in one
    // query. Best effort: if claims cannot be read, drafting carries on exactly as before.
    try {
      const rulesByClient = await usableClaimsByClient(supabase, clientIds, ["rule", "preference"]);
      for (const [id, claims] of Object.entries(rulesByClient)) {
        if (clientMap[id] && claims.length) clientMap[id].standing_rules = claimsToPrompt(claims, 1200);
      }
    } catch (e) {
      console.error("fill-scheduled-content: reading claims failed (continuing without):", e);
    }

    const results: { id: string; success: boolean; skipped?: boolean; error?: string }[] = [];

    // The edge gateway cuts a request off at 150s of idle time. A slot takes
    // 15-25s (draft, topic, claims/QA), so stop starting new ones early enough
    // to leave room for the image kick-off below, and tell the caller to run
    // again instead of letting the request die with its work half-reported.
    const startedAt = Date.now();
    const LOOP_BUDGET_MS = 85_000;
    let stoppedEarly = false;

    // Cache each client's social pillars. Which pillar a post serves is picked
    // per slot from recent usage (pickPillar), so rotation survives across runs.
    const pillarsByClient: Record<string, { name: string; description: string }[]> = {};
    // The strategy brief of the slot's own cycle (what each channel is for), read once per cycle, and whether the
    // cycle review is live for the client right now: the brief follows that setting at caption time, not only when
    // it was built, so switching the review off stops it at once.
    const briefByCycle: Record<string, SocialBrief | null> = {};
    // Angle plan: each client's social slots in this run get their angles decided TOGETHER (so they differ by
    // construction), steered by that client's own past results and rejections. A client's pool is built once,
    // on its first social slot; slots the plan could not cover fall back to the per-post editor below.
    const anglePoolByClient: Record<string, PlannedAngle[]> = {};
    const reviewLiveByClient: Record<string, boolean> = {};

    for (const slot of slots) {
      if (Date.now() - startedAt > LOOP_BUDGET_MS) {
        stoppedEarly = true;
        break;
      }
      try {
        // Short lease on this slot so an overlapping run (cron + manual, or a slow run and the
        // next one) does not draft, and pay for, the same slot twice.
        if (!(await claimSlot(supabase, slot.id))) {
          console.log(`Slot ${slot.id} is being drafted by another run, skipping`);
          results.push({ id: slot.id, success: true, skipped: true });
          continue;
        }
        const client = clientMap[slot.client_account_id];
        if (!client) throw new Error("Client not found");

        const recentTopics = recentByClient[slot.client_account_id] || [];
        const recentFeedback = feedbackByClient[slot.client_account_id] || [];
        const recentApproved = approvedByClient[slot.client_account_id] || [];

        // On-strategy: pick the next pillar in rotation for this client.
        if (!(slot.client_account_id in pillarsByClient)) {
          pillarsByClient[slot.client_account_id] = await getSocialPillarDetails(supabase, slot.client_account_id);
        }
        const pillarList = pillarsByClient[slot.client_account_id];
        const pillar = pickPillar(
          pillarList.map((p) => p.name),
          recentPillarsByClient[slot.client_account_id] ?? [],
        );

        // Round-robin position for this slot: how many of the client's posts are
        // scheduled before it. Monotonic across runs and platforms (unlike a
        // per-run counter), so consecutive posts always move to the next
        // service / differentiator / angle instead of re-picking the first.
        const { count: postsBefore } = await supabase
          .from("content_calendar")
          .select("id", { count: "exact", head: true })
          .eq("client_account_id", slot.client_account_id)
          .eq("content_type", "social_post")
          .lt("scheduled_for", slot.scheduled_for ?? new Date().toISOString());
        const isSocialPost = slot.content_type === "social_post";
        const recentOpenings = recentOpeningsByClient[slot.client_account_id] ?? [];
        // Least-recently-used post shape for this platform; the post index only
        // breaks ties so clients don't march through formats in lockstep.
        let format: PostFormat | undefined = isSocialPost
          ? pickFormat(slot.platform, recentFormatsByClient[slot.client_account_id] ?? [], postsBefore ?? 0)
          : undefined;
        const pillarDescription = pillarList.find((p) => p.name === pillar)?.description || undefined;
        // A story-led pillar ("case studies", "success stories") with no verified
        // client story to draw on would otherwise push the writer into inventing
        // one. Run it as a clearly illustrative scenario instead.
        const verifiedFacts: string[] = Array.isArray((client.context_profile as any)?.verified_facts) ? (client.context_profile as any).verified_facts : [];
        const narrative = isSocialPost && NARRATIVE_PILLAR.test(`${pillar ?? ""} ${pillarDescription ?? ""}`) &&
          !verifiedFacts.some((f) => /case stud|testimonial|success stor/i.test(String(f)));
        if (narrative && slot.platform !== "twitter") {
          const want = ((postsBefore ?? 0) % 2) ? "scenario" : "before_after";
          format = POST_FORMATS.find((f) => f.id === want) ?? format;
        }
        // Plan step: decide every social slot's angle for this client at once, learning from the past.
        if (isSocialPost && !(slot.client_account_id in anglePoolByClient)) {
          const mine = slots.filter((s: any) => s.client_account_id === slot.client_account_id && s.content_type === "social_post");
          const learnings = learningLines(summariseLearnings(traitPerformance(await gatherPerformance(supabase, slot.client_account_id))));
          anglePoolByClient[slot.client_account_id] = await planAngles({
            clientId: client.id,
            businessName: client.business_name,
            industry: client.industry,
            audience: client.context_profile?.target_audience || "local customers",
            facts: buildClientContext(client),
            services: client.context_profile?.services,
            pillars: pillarList,
            slotPlatforms: mine.map((s: any) => s.platform),
            history: planHistory(recentRowsByClient[slot.client_account_id] ?? []),
            learnings,
            rejections: recentFeedback.map((f) => f.reason),
          });
          console.log(`Angle plan for ${client.business_name}: ${anglePoolByClient[slot.client_account_id].length}/${mine.length} angles${learnings ? " (with learnings)" : ""}`);
        }
        const planned = isSocialPost ? takeAngle(anglePoolByClient[slot.client_account_id] ?? [], pillar) : null;
        // Editor step: the planned angle, or (plan missing or short) one fresh, specific angle chosen before writing.
        const brief: PostAngle | null = planned
          ? { angle: planned.angle, hook: planned.hook }
          : isSocialPost
          ? await planPostAngle({
              clientId: client.id,
              businessName: client.business_name,
              industry: client.industry,
              audience: client.context_profile?.target_audience || "local customers",
              facts: buildClientContext(client),
              pillar,
              pillarDescription,
              format,
              platform: slot.platform,
              recentTopics,
              services: client.context_profile?.services,
              narrative,
            })
          : null;
        const cid = slot.client_account_id;
        if (!(cid in reviewLiveByClient)) reviewLiveByClient[cid] = (await reviewMode(supabase, cid)) === "live";
        const briefKey = slot.cycle_id ?? `latest:${cid}`;
        if (reviewLiveByClient[cid] && !(briefKey in briefByCycle)) {
          let q = supabase.from("client_cycles").select("social_brief").eq("client_account_id", cid);
          q = slot.cycle_id
            ? q.eq("id", slot.cycle_id)
            : q.in("status", ["planning", "active"]).order("period_end", { ascending: false }).limit(1);
          const { data: cyc, error: briefErr } = await q.maybeSingle();
          if (briefErr) console.warn(`fill-scheduled-content: reading the cycle brief for ${cid} failed: ${briefErr.message}`);
          briefByCycle[briefKey] = (cyc?.social_brief as SocialBrief | null) ?? null;
        }
        const rot: Rotation = {
          index: postsBefore ?? 0,
          channelBrief: reviewLiveByClient[cid] ? channelBriefLine(briefByCycle[briefKey], slot.platform, pillarList.map((p) => p.name)) : "",
          format,
          brief,
          recentOpenings: isSocialPost ? recentOpenings : [],
          mentionSeason: shouldMentionSeason(postsBefore ?? 0),
          ctaType: ctaTypeFor(postsBefore ?? 0),
          narrative,
          pillarDescription: pillarList.find((p) => p.name === pillar)?.description || undefined,
          // What was already posted under THIS pillar -- the general recent-topics
          // list is too coarse to stop "same subject, new wording" within a pillar.
          pillarTopics: pillar
            ? collectRecentTopics((recentRowsByClient[slot.client_account_id] ?? []).filter((r) => r.metadata?.pillar === pillar), 8)
            : [],
        };

        let generatedContent = await generateContent(supabase, slot, client, recentTopics, recentFeedback, recentApproved, GROQ_API_KEY, pillar, rot);

        // Opening check: a draft that opens like a recent post, or with a
        // reflex opener ("Trusted by...", "Many X struggle..."), gets one
        // rewrite. Best-effort -- the retry only replaces the draft if it is
        // usable and no longer collides.
        if (isSocialPost && isUsableCaption(generatedContent) && openingCollision(generatedContent, rot.recentOpenings)) {
          const retryFeedback: ContentFeedbackItem[] = [
            {
              content_type: slot.content_type,
              title: "Previous draft",
              reason: `The opening "${openingOf(generatedContent)}" repeats an earlier post or a stock opener. Rewrite so the first sentence is different in wording and structure, and starts inside the situation or the point.`,
            },
            ...recentFeedback,
          ];
          try {
            const retry = await generateContent(supabase, slot, client, recentTopics, retryFeedback, recentApproved, GROQ_API_KEY, pillar, rot);
            if (isUsableCaption(retry) && !openingCollision(retry, rot.recentOpenings)) generatedContent = retry;
          } catch (e) {
            console.warn("opening-rewrite failed, keeping first draft:", e instanceof Error ? e.message : e);
          }
        }

        // Copy checks enforced in code (comma-spliced endings, overused words,
        // "Share your...", no mention of the business, over-long tweets). One
        // targeted rewrite; the retry only replaces the draft if it has fewer problems.
        if (isSocialPost && isUsableCaption(generatedContent)) {
          const copyCtx = { businessName: client.business_name, services: client.context_profile?.services, platform: slot.platform };
          const first = copyViolations(generatedContent, copyCtx);
          if (first.length) {
            const copyFeedback: ContentFeedbackItem[] = [
              { content_type: slot.content_type, title: "Previous draft", reason: `Rewrite this post and fix these problems: ${first.join("; ")}.` },
              ...recentFeedback,
            ];
            try {
              const retry = await generateContent(supabase, slot, client, recentTopics, copyFeedback, recentApproved, GROQ_API_KEY, pillar, rot);
              if (isUsableCaption(retry) && copyViolations(retry, copyCtx).length < first.length && !openingCollision(retry, rot.recentOpenings)) {
                generatedContent = retry;
              }
            } catch (e) {
              console.warn("copy-rewrite failed, keeping first draft:", e instanceof Error ? e.message : e);
            }
          }
          generatedContent = stripTrailingEllipsis(generatedContent);
        }

        // Social posts skip the QA check below: the client reviews them in their
        // Approvals tab, so an AI/admin gate in front of that is wasted time and
        // tokens. Blogs and other platforms keep it.
        const isSocial = AUTO_FORWARD_PLATFORMS.has(slot.platform);

        // Caption gate: never draft or forward an empty post. Throwing leaves
        // the slot as a placeholder so the next run retries it.
        if (!isUsableCaption(generatedContent)) {
          throw new Error("AI returned an empty or too-short caption");
        }

        // Self-QA: cheap second-model critique, best-effort. A QA failure
        // (null) never blocks the draft. Skipped for social (see isSocial).
        const qa = isSocial
          ? null
          : await critiqueContent(
              generatedContent,
              slot.content_type,
              client.context_profile?.tone || "professional",
              client.id,
            );
        const flagged = qaNeedsAttention(qa);
        // Social platforms go straight to the client's approval queue.
        const autoForward = AUTO_FORWARD_PLATFORMS.has(slot.platform);

        // Ledger entry: what this post is about, so later drafts (this run,
        // next week, next cycle) steer away from it. Best-effort.
        const topic = await extractTopic(generatedContent, slot.platform, slot.client_account_id);

        // Save the draft to generated_content. Include full traceability
        // metadata so the admin panel can link back to the slot.
        const { data: draftRecord, error: draftErr } = await supabase
          .from("generated_content")
          .insert({
            client_id: slot.client_account_id,
            content_type: toDbContentType(slot.content_type),
            title: slot.title,
            content: generatedContent,
            status: autoForward ? "approved" : "pending_admin_review",
            metadata: {
              source: "fill-scheduled-content",
              content_calendar_slot_id: slot.id,
              platform: slot.platform,
              scheduled_for: slot.scheduled_for,
              context_used: !!(client.context_profile),
              generated_at: new Date().toISOString(),
              ...(topic ? { topic } : {}),
              ...(pillar ? { pillar } : {}),
              ...(format ? { format: format.id } : {}),
              ...(qa ? { qa } : {}),
              ...(autoForward ? { auto_forwarded: true } : {}),
            },
          })
          .select("id")
          .single();

        if (draftErr || !draftRecord) {
          const why = draftErr?.message ?? "no row returned";
          console.error(`generated_content insert failed for slot ${slot.id}:`, why);
          try {
            await supabase.from("automation_alerts").insert({
              alert_type: "data_error",
              // error, not warning: the digest only emails error/high/critical
              severity: "error",
              title: "generated_content insert failed in fill-scheduled-content",
              message: why,
              source: "fill-scheduled-content",
              metadata: { slot_id: slot.id, client_id: slot.client_account_id, timestamp: new Date().toISOString() },
            });
          } catch { /* best-effort */ }
          // Stop here. Writing the draft text to the slot anyway (as this used to) made it
          // look filled with content_id = null: never retried, never forwarded to the client.
          // Left untouched it stays a placeholder and the next run drafts it again.
          throw new Error(`generated_content insert failed: ${why}`);
        }

        // Update the calendar slot with the generated draft text (and the
        // forward link to generated_content, so downstream consumers --
        // content_approvals matching, admin panel, this backfill's future
        // self) can join the two tables). Still leaves status="draft" and
        // client_approved=false unless auto-forwarded above — the slot is
        // NOT schedulable until a client_approvals row is approved and
        // handle-approval creates the scheduled row.
        const { error: updateErr } = await supabase
          .from("content_calendar")
          .update({
            content: generatedContent,
            content_id: draftRecord?.id ?? null,
            metadata: {
              ...((slot.metadata as object) || {}),
              ai_draft_generated: true,
              generated_at: new Date().toISOString(),
              context_used: !!(client.context_profile),
              ...(topic ? { topic } : {}),
              ...(pillar ? { pillar } : {}),
              ...(format ? { format: format.id } : {}),
              // Kept so later results can be grouped by them (anglePlan.traitPerformance): what worked, per service and stage.
              ...(planned?.service ? { service: planned.service } : {}),
              ...(planned?.stage ? { stage: planned.stage } : {}),
              ...(planned ? { planned_angle: planned.angle } : {}),
              ...(isSocialPost ? { brief: makeBrief({
                topic: topic ?? undefined,
                theme: pillar,
                channel: slot.platform,
                goal: planned?.stage,
                audience: client.context_profile?.target_audience || "local customers",
                angle: brief?.angle,
                hook: brief?.hook,
                format: format?.id,
              }) } : {}),
            },
          })
          .eq("id", slot.id);

        if (updateErr) throw new Error(`Failed to update slot draft text: ${updateErr.message}`);

        // Later slots in this same run see this one too.
        if (topic) (recentByClient[slot.client_account_id] ??= []).unshift(topic);
        (recentPillarsByClient[slot.client_account_id] ??= []).unshift(pillar ?? null);
        (recentFormatsByClient[slot.client_account_id] ??= []).unshift(format?.id ?? null);
        if (isSocialPost) (recentOpeningsByClient[slot.client_account_id] ??= []).unshift(openingOf(generatedContent));

        if (autoForward && draftRecord?.id) {
          // QA passed on a target social platform -- skip the manual admin
          // click and send straight to the client's Approvals tab.
          const { error: approvalErr } = await supabase.from("content_approvals").insert({
            client_account_id: slot.client_account_id,
            content_id: draftRecord.id,
            content_type: slot.content_type,
            title: slot.title || "Untitled",
            content_preview: generatedContent.substring(0, 300),
            full_content: generatedContent,
            status: "pending",
            publish_status: "pending",
            platform: slot.platform,
            scheduled_for: slot.scheduled_for,
            submitted_at: new Date().toISOString(),
          });

          if (approvalErr) {
            console.error(`content_approvals insert failed for slot ${slot.id}:`, approvalErr.message);
            // The draft was saved as "approved" for the client, but the approval row the client
            // sees does not exist. Fall back to the admin review queue so it is not invisible,
            // and say so loudly.
            const { error: demoteErr } = await supabase
              .from("generated_content")
              .update({ status: "pending_admin_review" })
              .eq("id", draftRecord.id);
            if (demoteErr) console.error(`could not move draft ${draftRecord.id} to admin review:`, demoteErr.message);
            try {
              await supabase.from("automation_alerts").insert({
                alert_type: "data_error",
                severity: "error",
                title: "Client approval not created in fill-scheduled-content",
                message: `${approvalErr.message}. Draft ${draftRecord.id} moved to admin review.`,
                source: "fill-scheduled-content",
                metadata: { slot_id: slot.id, client_id: slot.client_account_id, generated_content_id: draftRecord.id },
              });
            } catch { /* best-effort */ }
          }

          try {
            await supabase.from("activity_feed").insert({
              client_account_id: slot.client_account_id,
              activity_type: "content_sent_for_approval",
              title: `Sent to client for approval: ${slot.title}`,
              description: `${slot.content_type} for ${slot.platform} ${qa ? `passed QA (score ${qa.score}/10) and ` : ""}was sent straight to the client for approval — no admin action needed.`,
              icon: "send",
              metadata: {
                content_calendar_slot_id: slot.id,
                generated_content_id: draftRecord.id,
                platform: slot.platform,
                scheduled_for: slot.scheduled_for,
                qa,
              },
            });
          } catch { /* best-effort */ }

          console.log(`Draft auto-forwarded to client approval for slot ${slot.id} (${slot.platform}/${slot.content_type})`);
        } else {
          // Notify admins that a draft is ready for review.
          try {
            await supabase.from("activity_feed").insert({
              client_account_id: slot.client_account_id,
              activity_type: "content_draft_ready",
              title: `Draft ready for admin review: ${slot.title}`,
              description: flagged
                ? `${slot.content_type} generated for ${slot.platform} — QA flagged it (score ${qa?.score}/10): ${qa?.issues.join("; ") || "brand tone mismatch"}.`
                : `${slot.content_type} generated for ${slot.platform} — needs admin review before going to client.`,
              icon: "file-text",
              metadata: {
                content_calendar_slot_id: slot.id,
                generated_content_id: draftRecord?.id || null,
                platform: slot.platform,
                scheduled_for: slot.scheduled_for,
                qa,
              },
            });
          } catch { /* best-effort */ }

          console.log(`Draft saved for slot ${slot.id} (${slot.platform}/${slot.content_type}) — awaiting admin review`);
        }

        results.push({ id: slot.id, success: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`Failed to fill slot ${slot.id}:`, msg);
        results.push({ id: slot.id, success: false, error: msg });
      }
    }

    // Kick off image generation for any freshly-drafted slots that need one
    // (currently Instagram). Two paths, in order:
    //   1. generate-social-images-batch: submits today's crop of missing
    //      images as one OpenAI Batch API job (~50% cheaper). The
    //      WORKER_RESOURCE_LIMIT crash that used to make this path stall
    //      forever was fixed on 2026-07-09 (resumable byte-offset apply in
    //      check-image-batches) but the call here was never restored -- this
    //      re-enables it. Each stamped slot gets ~24h for its batch to land
    //      before sync-fill-missing-images's deadline fallback (below) takes
    //      over, so batch failure/slowness never blocks a real post.
    //   2. sync-fill-missing-images: now gated to true-fallback duty (skips
    //      anything with a batch still in its window) rather than eagerly
    //      filling everything itself, which used to starve the batch path of
    //      ever having a slot to apply results to.
    // Both best-effort: a failure here shouldn't fail the whole drafting run.
    try {
      const batchRes = await supabase.functions.invoke("generate-social-images-batch", { body: {} });
      if (batchRes.error) {
        console.error("generate-social-images-batch invoke failed:", batchRes.error.message);
      } else {
        console.log("Image batch submission result:", JSON.stringify(batchRes.data));
      }
    } catch (e) {
      console.error("Failed to invoke generate-social-images-batch:", e instanceof Error ? e.message : e);
    }

    try {
      const fillRes = await supabase.functions.invoke("sync-fill-missing-images", { body: {} });
      if (fillRes.error) {
        console.error("sync-fill-missing-images invoke failed:", fillRes.error.message);
      } else {
        console.log("Image fill result:", JSON.stringify(fillRes.data));
      }
    } catch (e) {
      console.error("Failed to invoke sync-fill-missing-images:", e instanceof Error ? e.message : e);
    }

    return new Response(
      JSON.stringify({
        processed: results.length,
        successful: results.filter((r) => r.success).length,
        failed: results.filter((r) => !r.success).length,
        ...(stoppedEarly ? { stopped_early: true, remaining_in_batch: slots.length - results.length } : {}),
        results,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("fill-scheduled-content error:", error);

    try {
      await supabase.from("automation_alerts").insert({
        alert_type: "function_error",
        severity: "error",
        title: "Error in fill-scheduled-content",
        message: error instanceof Error ? error.message : "Unknown error",
        source: "fill-scheduled-content",
        metadata: { function_name: "fill-scheduled-content", timestamp: new Date().toISOString() },
      });
    } catch (_) { /* ignore */ }

    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
