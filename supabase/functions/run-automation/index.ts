import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/core/http.ts";
import { checkAdminAuth, isServiceRequest } from "../_shared/core/auth.ts";
import { unlockReadySteps } from "../_shared/client/workflowUnlock.ts";
import { queueCrawl } from "../_shared/seo/crawler/queue.ts";
import type { AutomationRequest } from "./types.ts";
import { normalizeJobType } from "./jobTypeAliases.ts";

import { sendIntakeForm } from "./handlers/send-intake-form.ts";
import { sendKickoffScheduler } from "./handlers/schedule-kickoff.ts";
import { runPageSpeedTest } from "./handlers/run-page-speed-test.ts";
import { createGoogleReviewLink } from "./handlers/create-google-review-link.ts";
import { createReviewQrCode } from "./handlers/create-review-qr-code.ts";
import { setupReviewAutomation } from "./handlers/setup-review-automation.ts";
import { sendReviewScripts } from "./handlers/send-review-scripts.ts";
import { createKpiDashboard } from "./handlers/create-kpi-dashboard.ts";
import { runSeoAudit } from "./handlers/run-seo-audit.ts";
import { runKeywordGapAnalysis } from "./handlers/run-keyword-gap-analysis.ts";
import { setupLeadAutomations } from "./handlers/setup-lead-automations.ts";
import { setupRetentionAutomations } from "./handlers/setup-retention-automations.ts";
import { generateMonthlyReport, runAiAutomation } from "./handlers/ai-automation.ts";
import { runCustomAutomation } from "./handlers/custom.ts";
import { addSegmentationLogicToFunnelSteps } from "./handlers/add-segmentation-logic.ts";
import { buildRenewalReminderSequence } from "./handlers/build-renewal-reminder-sequence.ts";
import { buildReviewToCaseStudyWorkflow } from "./handlers/build-review-to-case-study-workflow.ts";
import { buildLandingPages } from "./handlers/build-landing-pages.ts";
import { buildWebsiteRebuild } from "./handlers/build-website-rebuild.ts";
import { runAdvancedSeo } from "./handlers/run-advanced-seo.ts";
import { createLeadMagnet } from "./handlers/create-lead-magnet.ts";
import { buildSalesFunnel } from "./handlers/build-sales-funnel.ts";
import { setupSalesEnablement } from "./handlers/setup-sales-enablement.ts";
import { scheduleStrategyCall } from "./handlers/schedule-strategy-call.ts";
import { optimizeCrmPipeline } from "./handlers/optimize-crm-pipeline.ts";
import { createFullAnalyticsSuite } from "./handlers/create-full-analytics-suite.ts";
import { upsertSocialStrategy } from "../_shared/social/strategist/socialStrategy.ts";
import { tierPolicy } from "../_shared/billing/tierPolicy.ts";
import { notifyClientBlocked } from "../_shared/client/clientAlerts.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  let clientId: string | undefined;
  let taskId: string | undefined;
  let workflowId: string | undefined;
  let stepId: string | undefined;
  try {
    const body: AutomationRequest = await req.json();

    // Callers: process-agent-jobs / auto-run-client-tasks (service key
    // bearer) and the admin panel (session JWT + admin role, or the shared
    // ADMIN_PASSWORD in body/x-admin-password header).
    const bearer = (req.headers.get("authorization") ?? "").replace("Bearer ", "");
    const isServer = isServiceRequest(req);
    if (!isServer) {
      const password =
        req.headers.get("x-admin-password") ?? (body as unknown as Record<string, unknown>).password as string | undefined;
      const auth = await checkAdminAuth(req, supabase, password);
      if (!auth.authorized) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    clientId = body.clientId;
    taskId = body.taskId;
    workflowId = body.workflowId;
    stepId = body.stepId;
    const stepNumber = body.stepNumber;
    const inputData = body.inputData;

    const jobTypeRaw = body.jobType;
    const jobType = normalizeJobType(jobTypeRaw);

    console.log(`Running automation: rawJobType=${jobTypeRaw} normalizedJobType=${jobType} client=${clientId}`);

    // Get client info
    const { data: client, error: clientError } = await supabase
      .from("client_accounts")
      .select("*")
      .eq("id", clientId)
      .single();

    if (clientError || !client) {
      throw new Error(`Client not found: ${clientError?.message}`);
    }

    // Create automation job
    const { data: job, error: jobError } = await supabase
      .from("automation_jobs")
      .insert({
        client_id: clientId,
        job_type: jobType,
        status: "running",
        input_data: inputData || {},
        started_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (jobError) {
      throw new Error(`Failed to create job: ${jobError.message}`);
    }

    let result: Record<string, unknown> = {};

    // Route to appropriate handler
    switch (jobType) {
      case "send_intake_form":
        result = await sendIntakeForm(supabase, client);
        break;
      case "schedule_kickoff":
        result = await sendKickoffScheduler(supabase, client);
        break;
      case "run_page_speed_test":
        result = await runPageSpeedTest(supabase, client);
        break;
      case "create_google_review_link":
        result = await createGoogleReviewLink(supabase, client);
        break;
      case "create_review_qr_code":
        result = await createReviewQrCode(supabase, client);
        break;
      case "setup_review_automation":
        result = await setupReviewAutomation(supabase, client);
        break;
      case "send_review_scripts":
        result = await sendReviewScripts(supabase, client);
        break;
      case "create_kpi_dashboard":
      case "create_analytics_dashboard":
        result = await createKpiDashboard(supabase, client);
        break;
      case "run_seo_audit":
        result = await runSeoAudit(supabase, client);
        break;
      case "run_keyword_gap_analysis":
        result = await runKeywordGapAnalysis(supabase, client);
        break;
      case "setup_lead_automations":
        result = await setupLeadAutomations(supabase, client);
        break;
      case "setup_retention_automations":
        result = await setupRetentionAutomations(supabase, client);
        break;
      case "generate_monthly_report":
      case "generate_report":
        result = await generateMonthlyReport(supabase, client);
        break;
      case "email_sequence":
      case "content_generation":
      case "report":
        result = await runAiAutomation(supabase, client, jobType, inputData);
        break;
      case "custom":
        result = await runCustomAutomation(supabase, client, inputData);
        break;
      case "add_segmentation_logic_to_funnel_steps":
        result = await addSegmentationLogicToFunnelSteps(supabase, client, inputData);
        break;
      case "build_renewal_reminder_sequence":
        result = await buildRenewalReminderSequence(supabase, client, inputData);
        break;
      case "build_review_to_case_study_workflow":
        result = await buildReviewToCaseStudyWorkflow(supabase, client, inputData);
        break;
      case "build_landing_pages":
        result = await buildLandingPages(supabase, client, inputData);
        break;
      case "build_website_rebuild":
        result = await buildWebsiteRebuild(supabase, client, inputData);
        break;
      case "run_advanced_seo":
        result = await runAdvancedSeo(supabase, client, inputData);
        break;
      case "create_lead_magnet":
        result = await createLeadMagnet(supabase, client, inputData);
        break;
      case "build_sales_funnel":
        result = await buildSalesFunnel(supabase, client, inputData);
        break;
      case "setup_sales_enablement":
        result = await setupSalesEnablement(supabase, client, inputData);
        break;
      case "schedule_strategy_call":
        result = await scheduleStrategyCall(supabase, client, inputData);
        break;
      case "optimize_crm_pipeline":
        result = await optimizeCrmPipeline(supabase, client, inputData);
        break;
      case "create_full_analytics_suite":
        result = await createFullAnalyticsSuite(supabase, client, inputData);
        break;
      case "generate_social_strategy":
        result = await upsertSocialStrategy(supabase, client, tierPolicy(client.tier));
        break;
      case "extract_brand_assets": {
        if (!client.website_url) {
          result = { skipped: "no_website_url" };
          break;
        }
        // Awaited now, unlike the old seed-tier-workflow fire-and-forget
        // call this replaces -- this step's whole purpose is to let
        // content_generation/social_strategy depends_on it and know brand
        // context actually landed before they run.
        // Extraction is a convenience, never a gate: the very next onboarding
        // step ("Verify Brand Assets") lets the client upload from scratch. So
        // ANY failure here (unreachable/blocked site = 422, a 5xx from the
        // extractor, or a network error) skips the step instead of failing it.
        // Failing it left steps 3-5 locked behind a step the client can't see
        // or retry, i.e. a client silently stuck on day one.
        // Up to 2 attempts: default strategy, then "fallback" (browser UA +
        // alternate www host) for sites that tarpit/block the bot UA or our
        // datacenter egress. A 409 means a run is already in flight (queue
        // redelivery / client clicked re-scan) -- wait for it instead of
        // racing it or reporting a false "found nothing".
        const callExtractor = (mode: "default" | "fallback") =>
          fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/extract-brand-assets`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ client_account_id: clientId, website_url: client.website_url, mode, trigger: "onboarding" }),
          });
        const waitForActiveRun = async (): Promise<boolean> => {
          for (let i = 0; i < 24; i++) {
            await new Promise((r) => setTimeout(r, 5000));
            const { data: active } = await supabase
              .from("brand_extraction_runs")
              .select("id")
              .eq("client_account_id", clientId)
              .eq("status", "running")
              .maybeSingle();
            if (!active) return true;
          }
          return false;
        };
        let lastStatus = 0;
        let lastText = "";
        let done = false;
        for (const mode of ["default", "fallback"] as const) {
          try {
            let res = await callExtractor(mode);
            if (res.status === 409) {
              await waitForActiveRun();
              res = await callExtractor(mode);
            }
            if (res.ok) {
              result = await res.json();
              done = true;
              break;
            }
            lastStatus = res.status;
            lastText = await res.text();
          } catch (extractErr) {
            lastStatus = 0;
            lastText = extractErr instanceof Error ? extractErr.message : String(extractErr);
          }
          // 4xx other than timeouts/blocks (bad URL, private address) won't improve on retry.
          if (lastStatus === 400 || lastStatus === 403) break;
        }
        if (!done) {
          result = {
            skipped: lastStatus === 422 ? "scrape_failed" : lastStatus === 0 ? "extractor_unreachable" : "extractor_error",
            status: lastStatus,
            detail: lastText.slice(0, 500),
          };
          console.error(`extract-brand-assets failed after retries (${lastStatus}) for ${clientId}`, lastText);
          await supabase.from("automation_alerts").insert({
            alert_type: "function_error",
            severity: "warning",
            title: "Brand extraction failed after retries (client asked to upload manually)",
            message: `extract-brand-assets ended with ${lastStatus || "network error"} for client ${clientId} (${client.website_url}): ${lastText.slice(0, 300)}. Onboarding continued; the client was notified to upload brand assets.`,
            source: "run-automation",
            source_id: clientId,
          }).then(undefined, () => {});
        }
        // Tell the client the outcome either way -- the next step ("Verify
        // Brand Assets") is theirs, and before this they were never told
        // extraction had finished or that it found nothing (Truzon Solar sat
        // on an empty Brand Assets tab with no explanation).
        {
          const found = Array.isArray((result as any)?.assets) ? (result as any).assets.length : 0;
          await notifyClientBlocked(supabase, clientId, found > 0
            ? {
                notificationType: "brand_assets_ready",
                title: "Your brand assets are ready to review",
                description: `We found ${found} brand asset${found !== 1 ? "s" : ""} on your website (logos, colours, fonts and voice). Open Brand Assets in your portal and pick the ones that are right for you.`,
                dedupeHours: 1,
              }
            : {
                notificationType: "brand_assets_none",
                title: "Please add your brand assets",
                description: "We couldn't automatically pull your logo and colours from your website. Open Brand Assets in your portal and upload your logo so we can keep going.",
                dedupeHours: 1,
              }).catch((e: unknown) => console.error("brand extraction notify failed:", e));
        }
        // Read the whole site once so the company profile (services, audience, location, industry) fills in
        // without anyone pressing "crawl". The worker builds the profile when the crawl finishes. Like the
        // brand step this is a convenience: a failure to queue is logged, never a reason to fail onboarding.
        try {
          const q = await queueCrawl(supabase, clientId, { trigger: "onboarding", runAudit: false });
          if (!q.ok) console.error(`onboarding crawl not queued for ${clientId}: ${q.error}`);
        } catch (crawlErr) {
          console.error(`onboarding crawl not queued for ${clientId}:`, crawlErr instanceof Error ? crawlErr.message : crawlErr);
        }
        break;
      }
      default:
        throw new Error(`Unknown job type: ${jobType}`);
    }

    // Update task if provided
    if (taskId) {
      await supabase
        .from("client_tasks")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          automation_job_id: job.id,
          output_data: result,
        })
        .eq("id", taskId);
    }

    // Update job as completed
    await supabase
      .from("automation_jobs")
      .update({
        status: "completed",
        output_data: result,
        completed_at: new Date().toISOString(),
      })
      .eq("id", job.id);

    // If this run was driven by the onboarding checklist (advance-workflow
    // enqueued it against a workflow_steps row), close the loop: mark that
    // step completed and cascade the unlock so the rest of the checklist
    // actually advances. Previously nothing wrote back to workflow_steps
    // here, so every automation-type step stayed "in_progress" forever
    // once unlocked, wedging the whole chain behind it.
    if (workflowId && stepId) {
      await supabase
        .from("workflow_steps")
        .update({ status: "completed", completed_at: new Date().toISOString(), result })
        .eq("id", stepId)
        .in("status", ["in_progress", "failed"]);

      await unlockReadySteps(supabase, workflowId, stepNumber ?? null, clientId ?? null);
    }

    console.log(`Job ${job.id} completed successfully`);

    return new Response(
      JSON.stringify({ success: true, jobId: job.id, output: result }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    console.error("Automation error:", errorMessage);

    await supabase.from('automation_alerts').insert({
      alert_type: 'function_error',
      severity: 'error',
      title: `Error in run-automation`,
      message: error instanceof Error ? error.message : 'Unknown error',
      source: 'run-automation',
      source_id: clientId ?? undefined,
      metadata: {
        function_name: 'run-automation',
        client_id: clientId ?? null,
        error_message: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      },
    });

    // Update job status to failed if job was created
    try {
      if (clientId) {
        const { data: runningJobs } = await supabase
          .from("automation_jobs")
          .select("id")
          .eq("client_id", clientId)
          .eq("status", "running")
          .order("created_at", { ascending: false })
          .limit(1);

        if (runningJobs?.[0]) {
          await supabase
            .from("automation_jobs")
            .update({
              status: "failed",
              error_message: errorMessage,
              completed_at: new Date().toISOString(),
            })
            .eq("id", runningJobs[0].id);
        }
      }

      if (taskId) {
        await supabase
          .from("client_tasks")
          .update({
            status: "failed",
            notes: `Error: ${errorMessage}`,
          })
          .eq("id", taskId);
      }

      if (stepId) {
        await supabase
          .from("workflow_steps")
          .update({ status: "failed", result: { error: errorMessage } })
          .eq("id", stepId)
          .eq("status", "in_progress");
      }
    } catch (cleanupErr) {
      console.error("Failed to update error status:", cleanupErr);
    }

    return new Response(
      JSON.stringify({ error: errorMessage }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
