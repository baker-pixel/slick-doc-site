import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/core/http.ts";
import { callAIJson, AIError, NO_FABRICATION_GUARDRAIL } from "../_shared/ai/ai.ts";
import { parseOnPage } from "../_shared/seo/seoSignals.ts";
import { auditWebsiteDetailed, AUDIT_FAILURE_MESSAGES } from "../_shared/seo/websiteAudit.ts";
import { checkScanRateLimit } from "../_shared/core/scanRateLimit.ts";
import { isPublicHttpUrl } from "../_shared/core/urlSafety.ts";
import { recommendTier } from "../_shared/billing/systemTier.ts";
import { scoreEngagementRetention, scoreMetricsImprovement } from "../_shared/client/systemSignals.ts";
import { SCAN_SCORE_VERSION, scoreConversion, scoreSearchAndTechnical } from "../_shared/seo/scanScore.ts";


function measuredSummary(m: ReturnType<typeof scoreSearchAndTechnical>, c: ReturnType<typeof scoreConversion>): string {
  const checks = m.checks.length
    ? m.checks.slice(0, 8).map((x) => `  - ${x.title} (${x.severity}; on ${x.pages} of ${m.pagesChecked} pages checked)`).join("\n")
    : "  - none found";
  const signals = c.signals.map((x) => `  - ${x.found ? "FOUND" : "NOT FOUND"}: ${x.label}`).join("\n");
  return `MEASURED RESULTS (fixed rules over ${m.pagesChecked} page(s); copy these scores exactly):
- SEO score: ${m.seo}
- Technical score: ${m.technical}
- Conversion score: ${c.score}
Problems the SEO/technical rules found:
${checks}
What a visitor can do on the homepage:
${signals}${m.limited ? "\nNOTE: the homepage content is built with JavaScript and could not be fully read, so body-content checks were skipped." : ""}`;
}

function factsSummary(signals: ReturnType<typeof parseOnPage>): string {
  return `DETECTED FACTS (parsed directly from the HTML — this is ground truth, not a guess. Cite any MISSING item by name in your findings):
- Title tag: ${signals.title ? `present ("${signals.title.slice(0, 80)}")` : "MISSING"}
- Meta description: ${signals.meta_description ? "present" : "MISSING"}
- H1 tags found: ${signals.h1_count}
- Images missing alt text: ${signals.images_missing_alt} of ${signals.image_count}
- Mobile viewport tag: ${signals.has_viewport ? "present" : "MISSING"}
- Canonical tag: ${signals.has_canonical ? "present" : "MISSING"}
- Schema/structured data: ${signals.has_schema ? "present" : "MISSING"}
- Open Graph tags: ${signals.has_open_graph ? "present" : "MISSING"}
- Word count: ${signals.word_count}`;
}

/** Ground-truth fact -> finding text, guaranteed to appear regardless of what the LLM notices. */
function detectedIssueFindings(signals: ReturnType<typeof parseOnPage>) {
  const seo: { missing: boolean; keywords: string[]; text: string }[] = [
    { missing: !signals.title, keywords: ["title tag", "<title>", "missing title"], text: "Missing <title> tag — search engines have nothing to show as the page headline." },
    { missing: !signals.meta_description, keywords: ["meta description"], text: "Missing meta description tag — search results will show a generic or blank snippet." },
    { missing: signals.h1_count === 0, keywords: ["h1", "heading"], text: "No <h1> heading found on the page." },
    { missing: !signals.has_canonical, keywords: ["canonical"], text: "Missing canonical tag — risk of duplicate-content SEO issues." },
    { missing: !signals.has_schema, keywords: ["schema", "structured data"], text: "No structured data (schema markup) found." },
    { missing: !signals.has_open_graph, keywords: ["open graph", "og:"], text: "Missing Open Graph tags — links look bare when shared on social media." },
  ];
  const technical: { missing: boolean; keywords: string[]; text: string }[] = [
    { missing: !signals.has_viewport, keywords: ["viewport"], text: "Missing mobile viewport meta tag — page may not render correctly on phones." },
    { missing: signals.images_missing_alt > 0, keywords: ["alt text", "alt attribute"], text: `${signals.images_missing_alt} image(s) missing alt text.` },
  ];
  return { seo, technical };
}

function factAlreadyMentioned(findings: string[], keywords: string[]): boolean {
  const joined = findings.join(" ").toLowerCase();
  return keywords.some((k) => joined.includes(k));
}

/** Facts that are PRESENT, phrased positively — for a genuine "what's working" list. */
function detectedStrengthFindings(signals: ReturnType<typeof parseOnPage>): string[] {
  const strengths: string[] = [];
  if (signals.title) strengths.push("Title tag is present");
  if (signals.meta_description) strengths.push("Meta description is present");
  if (signals.has_viewport) strengths.push("Mobile viewport configured correctly");
  if (signals.has_canonical) strengths.push("Canonical tag is present");
  if (signals.has_schema) strengths.push("Structured data (schema markup) found");
  if (signals.has_open_graph) strengths.push("Open Graph tags present for social sharing");
  return strengths;
}

/** Force any ground-truth issue the LLM didn't mention into the findings — the LLM's job is
 * framing/prioritization, not detection, so a miss here must never silently disappear. Also
 * attaches flat detectedStrengths/detectedGaps so callers don't have to guess sentiment out of
 * a findings array that mixes positives and negatives. */
function applyDetectedFacts(analysis: any, signals: ReturnType<typeof parseOnPage>) {
  const { seo, technical } = detectedIssueFindings(signals);
  analysis.seo ??= { score: 50, findings: [], recommendations: [] };
  analysis.technical ??= { score: 50, findings: [], recommendations: [] };
  analysis.seo.findings = Array.isArray(analysis.seo.findings) ? analysis.seo.findings : [];
  analysis.technical.findings = Array.isArray(analysis.technical.findings) ? analysis.technical.findings : [];

  for (const fact of seo) {
    if (fact.missing && !factAlreadyMentioned(analysis.seo.findings, fact.keywords)) {
      analysis.seo.findings.unshift(fact.text);
    }
  }
  for (const fact of technical) {
    if (fact.missing && !factAlreadyMentioned(analysis.technical.findings, fact.keywords)) {
      analysis.technical.findings.unshift(fact.text);
    }
  }
  analysis.seo.findings = analysis.seo.findings.slice(0, 6);
  analysis.technical.findings = analysis.technical.findings.slice(0, 6);

  analysis.detectedGaps = [...seo, ...technical].filter((f) => f.missing).map((f) => f.text);
  analysis.detectedStrengths = detectedStrengthFindings(signals);
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  try {
    const { url, industry, prospect, hp } = await req.json();
    let prospectId: string | null = null;
    let reportToken: string | null = null;

    if (!url) {
      return new Response(
        JSON.stringify({ error: "URL is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Honeypot: the real form never fills this hidden field; bots usually do.
    // Answer like a rate limit so a bot learns nothing, and spend nothing.
    if (typeof hp === "string" && hp.trim() !== "") {
      return new Response(
        JSON.stringify({ error: "Too many requests. Please try again later." }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Reject non-public addresses before anything is saved or fetched (SSRF).
    if (typeof url !== "string" || !isPublicHttpUrl(url)) {
      return new Response(
        JSON.stringify({ error: AUDIT_FAILURE_MESSAGES.invalid_url, reason: "invalid_url" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Anonymous visitors are rate limited; internal callers (backfill job etc.)
    // authenticate with the service key and are exempt.
    const bearer = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const isInternal = !!bearer && bearer === Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!isInternal) {
      const limit = await checkScanRateLimit(
        supabase,
        req,
        typeof prospect?.email === "string" ? prospect.email : null,
      );
      if (!limit.allowed) {
        const message = limit.scope === "global"
          ? "We're getting a lot of scans right now. Please try again in a little while, or book a free call and we'll review your site by hand."
          : "You've run a lot of scans in a short time. Please try again later, or book a free call and we'll review your site by hand.";
        return new Response(
          JSON.stringify({ error: message, reason: "rate_limited", retryAfterMinutes: limit.retryAfterMinutes }),
          {
            status: 429,
            headers: { ...corsHeaders, "Content-Type": "application/json", "Retry-After": String(limit.retryAfterMinutes * 60) },
          }
        );
      }
    }

    const prospectName = typeof prospect?.name === "string" ? prospect.name.trim() : "";
    const prospectEmail = typeof prospect?.email === "string" ? prospect.email.trim() : "";
    const prospectBusinessType =
      typeof prospect?.businessType === "string" && prospect.businessType.trim().length > 0
        ? prospect.businessType.trim()
        : null;

    if (prospectName && prospectEmail) {
      // A retry (site was down, typo fixed) shouldn't create a second lead row:
      // reuse the same person + site from the last day.
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: existing } = await supabase
        .from("prospects")
        .select("id, report_token")
        .eq("email", prospectEmail)
        .eq("website_url", url)
        .eq("source", "inbound")
        .gte("created_at", dayAgo)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existing) {
        prospectId = existing.id;
        reportToken = existing.report_token;
      } else {
        const { data: savedProspect, error: prospectError } = await supabase
          .from("prospects")
          .insert({
            name: prospectName,
            email: prospectEmail,
            business_type: prospectBusinessType,
            website_url: url,
          })
          .select("id, report_token")
          .single();

        if (prospectError) {
          console.error("Prospect insert error:", prospectError);
          throw new Error("Failed to save prospect");
        }

        prospectId = savedProspect.id;
        reportToken = savedProspect.report_token;
      }
    }

    console.log("Analyzing website:", url, "Industry:", industry || "not specified");

    let auditResult = await auditWebsiteDetailed(url);
    // An un-rendered JavaScript shell has nothing to measure; scoring it would report a near-perfect site.
    if (auditResult.ok && auditResult.audit.signals.looks_like_empty_spa) {
      auditResult = { ok: false, reason: "needs_javascript" };
    }
    if (!auditResult.ok) {
      // The lead is already saved but got no report -- surface it so someone
      // can follow up instead of the visitor silently hearing nothing.
      if (prospectId) {
        await supabase.from("automation_alerts").insert({
          alert_type: "function_error",
          severity: "warning",
          title: "Quick Analysis could not fetch the site",
          message: `Could not scan ${url} for ${prospectEmail} (${auditResult.reason}); no report was sent.`,
          source: "analyze-website",
          metadata: {
            function_name: "analyze-website",
            prospect_id: prospectId,
            url,
            reason: auditResult.reason,
            http_status: auditResult.status ?? null,
            timestamp: new Date().toISOString(),
          },
        });
      }
      return new Response(
        JSON.stringify({ error: AUDIT_FAILURE_MESSAGES[auditResult.reason], reason: auditResult.reason }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const audit = auditResult.audit;
    const { html: htmlContent, signals, readiness, additionalPages, pageSignals, contactHtml } = audit;

    // The numbers come from fixed, evidence-backed rules; the AI below only explains them.
    const measured = scoreSearchAndTechnical(pageSignals);
    const conversion = scoreConversion(htmlContent, contactHtml);
    console.log("Fetched HTML length:", htmlContent.length, "| additional pages found:", additionalPages.length);

    const truncatedHtml = htmlContent.substring(0, 50000);

    const additionalPagesBlock = additionalPages.length
      ? `\n\nADDITIONAL REAL PAGES FOUND ON THIS SITE (use these ONLY to make context_profile more accurate and specific -- real services, differentiators, location, audience. Do not treat their presence/absence as an SEO signal, and do not invent anything beyond what's written here):\n` +
        additionalPages.map((p) => `--- ${p.url} ---\n${p.text}`).join("\n\n")
      : "";

    const GROQ_API_KEY = Deno.env.get("GROQ_API_KEY");
    if (!GROQ_API_KEY) {
      throw new Error("GROQ_API_KEY is not configured");
    }

    // The visitor-selected business type is only a hint: people pick the wrong
    // one (or the nearest one), and treating it as fact produced advice for the
    // wrong business (menus and reservations for a corporate AI company). The
    // site's own content always wins. Also sanitized: it's visitor input that
    // lands inside a prompt.
    const industryHint = typeof industry === "string"
      ? industry.replace(/[\r\n]+/g, " ").replace(/[^\p{L}\p{N} &/,'.-]/gu, "").trim().slice(0, 60)
      : "";
    const industryContext = industryHint
      ? `\nThe visitor picked "${industryHint}" as their business type. Treat that as an UNVERIFIED HINT, never as fact. What the website itself says always wins: if the site clearly describes a different kind of business, base every finding, recommendation and quick win on what the site actually does, and NEVER recommend features that only make sense for the hinted industry (for example menus, table reservations, appointment booking, product catalogs) unless the site's own content supports them. Use the hint only to break ties when the site is ambiguous.`
      : "";

    const systemPrompt = `You are an expert digital marketing and web development analyst. Explain a website's MEASURED results to the business owner in plain, specific language.${industryContext}

The scores were measured by fixed rules and are given to you under MEASURED RESULTS in the user message. Do not re-score, argue with or soften them: copy each score into its "score" field exactly as given. Your job is the explanation: what the measured problems mean for this business, what to fix first, and how. Only discuss problems that appear in MEASURED RESULTS or in the DETECTED FACTS; never claim the page has or lacks something those do not show.

Return your analysis as a JSON object with this exact structure:
{
  "overallScore": <any number; it is replaced by the measured overall score>,
  "seo": {
    "score": <the measured SEO score, copied exactly>,
    "findings": [<3-4 SPECIFIC findings citing actual HTML elements found or missing>],
    "recommendations": [<2-3 actionable SEO recommendations>]
  },
  "conversion": {
    "score": <the measured conversion score, copied exactly>,
    "findings": [<3-4 SPECIFIC findings about conversion elements>],
    "recommendations": [<2-3 actionable conversion recommendations>]
  },
  "technical": {
    "score": <the measured technical score, copied exactly>,
    "findings": [<3-4 SPECIFIC technical findings>],
    "recommendations": [<2-3 actionable technical recommendations>]
  },
  "quickWins": [
    {
      "title": "<short title>",
      "description": "<what to do and why it matters>",
      "impact": "high" | "medium",
      "effort": "low" | "medium"
    }
  ],
  "actionPlan": {
    "week1": {
      "title": "Quick Fixes",
      "tasks": ["<task 1>", "<task 2>"]
    },
    "week2to4": {
      "title": "Foundation Building", 
      "tasks": ["<task 1>", "<task 2>"]
    },
    "month2to3": {
      "title": "Growth Acceleration",
      "tasks": ["<task 1>", "<task 2>"]
    }
  },
  "summary": "<2-3 sentence summary>",
  "context_profile": {
    "industry": "a short industry/business-type label, e.g. 'Residential HVAC', 'Family Law', 'Med Spa'",
    "services": ["list of specific services or products offered — be specific, e.g. 'HVAC repair' not 'services'"],
    "differentiators": ["key differentiators or USPs visible on the site — e.g. '20+ years experience', 'family-owned', '24/7 emergency service'"],
    "target_audience": "who they primarily serve based on site content",
    "location": "geographic area or city if detectable from the site",
    "tone": "one of: professional, friendly, casual, expert — based on site copy style",
    "business_summary": "one sentence plain-English description of what this business does and who it serves"
  }
}

Additionally, extract a context_profile object from the website with the fields shown above. Be specific about services — list actual offerings, not generic terms. Every field must come from something actually present on the page(s) — if a field genuinely isn't determinable from the content given, leave it empty rather than guessing or inventing a plausible-sounding value. This context_profile becomes the source of truth other tools use to write marketing copy about this business, so it must never contain a claim the site itself doesn't make.

Reference SPECIFIC elements from the HTML to explain each finding. Any item flagged MISSING in the DETECTED FACTS block below is confirmed absent — always name it explicitly in the relevant findings, never omit it.${NO_FABRICATION_GUARDRAIL}`;

    const userPrompt = `Analyze this website HTML for SEO, conversion optimization, and technical performance:

URL: ${url}
${industryHint ? `Business type (visitor-selected hint, unverified): ${industryHint}` : ""}

${factsSummary(signals)}

${measuredSummary(measured, conversion)}

HTML Content:
${truncatedHtml}
${additionalPagesBlock}

Provide your analysis as a valid JSON object.`;

    console.log("Sending to AI for analysis...");

    let analysis: any;
    try {
      analysis = await callAIJson<any>({
        source: "analyze-website",
        system: systemPrompt,
        prompt: userPrompt,
        maxTokens: 4096,
      });
      console.log("AI response received");
    } catch (e) {
      const status = e instanceof AIError ? e.status : null;
      if (status === 429) {
        return new Response(
          JSON.stringify({ error: "Rate limit exceeded. Please try again in a few moments." }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (status === 402) {
        return new Response(
          JSON.stringify({ error: "AI credits exhausted. Please try again later." }),
          { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (e instanceof AIError) throw new Error("AI analysis failed");
      throw e;
    }

    applyDetectedFacts(analysis, signals);

    // Scores are the measured ones whatever the model wrote.
    analysis.seo.score = measured.seo;
    analysis.technical.score = measured.technical;
    analysis.conversion ??= { findings: [], recommendations: [] };
    analysis.conversion.score = conversion.score;
    // Conversion text comes from the same signals as the score, so the words can't contradict the number.
    analysis.conversion.findings = conversion.findings;
    analysis.conversion.recommendations = conversion.recommendations;

    // Two more SYSTEM categories a page fetch can honestly speak to --
    // ground-truth detected (regex over the HTML), never LLM-guessed. The
    // other two SYSTEM categories (Sequence & Nurture, Transaction
    // Activation) need real business-operations answers no page fetch can
    // provide, so Quick Analysis's frontend shows those locked rather than
    // faking a score for them here.
    analysis.engagement = scoreEngagementRetention(htmlContent);
    analysis.metrics = scoreMetricsImprovement(htmlContent);

    // Headline score = average of the 4 SYSTEM categories a site scan can
    // actually assess (Search & Visibility merges seo+technical; Yield is
    // conversion; Engagement/Metrics are the ground-truth signals above) --
    // must match what QuickAnalysis.tsx computes and displays, so the score
    // saved to `prospects` (and used for tier recommendation + the emailed
    // PDF) never disagrees with the on-screen report for the same scan.
    const searchVisibilityScore = Math.round((analysis.seo.score + analysis.technical.score) / 2);
    const systemOverallScore = Math.round(
      (searchVisibilityScore + analysis.conversion.score + analysis.engagement.score + analysis.metrics.score) / 4,
    );

    analysis.overallScore = systemOverallScore;
    analysis.measurement = {
      version: SCAN_SCORE_VERSION,
      pages_checked: measured.pagesChecked,
      limited: measured.limited,
      checks: measured.checks.slice(0, 8),
      conversion_signals: conversion.signals,
    };

    if (prospectId) {
      const topWeaknesses = [
        ...analysis.seo.recommendations.slice(0, 1),
        ...analysis.conversion.recommendations.slice(0, 1),
        ...analysis.technical.recommendations.slice(0, 1),
      ].slice(0, 3);

      const contextProfile = analysis.context_profile
        ? { ...analysis.context_profile, source: "website_scan", partial: false }
        : null;

      const { error: updateError } = await supabase
        .from("prospects")
        .update({
          gap_score: systemOverallScore,
          top_weaknesses: topWeaknesses,
          recommended_tier: recommendTier(systemOverallScore),
          analysis_snapshot: analysis,
          ...(contextProfile ? { context_profile: contextProfile } : {}),
        })
        .eq("id", prospectId);

      if (updateError) {
        console.error("Prospect update error:", updateError);
      }

      const { error: readinessError } = await supabase
        .from("ai_readiness_scores")
        .upsert({ prospect_id: prospectId, ...readiness }, { onConflict: "prospect_id" });
      if (readinessError) {
        console.error("AI readiness score insert error:", readinessError);
      }

      // Report email (PDF): sent from here, not from the visitor's browser, so
      // closing the tab or losing signal right after the scan can't swallow it.
      // send-prospect-report is idempotent (report_sent_at) and logs its own
      // failures to automation_alerts. Runs in the background so the visitor
      // isn't kept waiting on PDF rendering.
      if (!updateError) {
        const reportSend = fetch(`${Deno.env.get("SUPABASE_URL")!}/functions/v1/send-prospect-report`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`,
          },
          body: JSON.stringify({ prospectId }),
        })
          .then(async (r) => {
            if (!r.ok) console.error("send-prospect-report failed:", r.status, await r.text());
          })
          .catch((e) => console.error("send-prospect-report request error:", e));
        // deno-lint-ignore no-explicit-any
        const runtime = (globalThis as any).EdgeRuntime;
        if (runtime?.waitUntil) runtime.waitUntil(reportSend);
        else await reportSend;
      }

      // Nurture: the report email above is a
      // one-off email -- nothing else enrolls a quick-scan lead into any
      // follow-up sequence, so today they get one email and go stranded. Reuse
      // the same generic sequence full-form gap-analysis leads already get
      // (queue-sequence-emails already skips this if the email/site matches an
      // existing client) so every non-converted lead lands in one pipeline
      // regardless of which entry point it came from.
      try {
        const baseUrl = Deno.env.get("SUPABASE_URL")!;
        const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        const nurtureRes = await fetch(`${baseUrl}/functions/v1/queue-sequence-emails`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
          body: JSON.stringify({
            triggerType: "gap_analysis_complete",
            recipientEmail: prospectEmail,
            recipientName: prospectName,
            data: {
              businessName: prospectBusinessType || new URL(url).hostname,
              websiteUrl: url,
              leadSource: "quick_analysis",
            },
          }),
        });
        if (!nurtureRes.ok) {
          console.error("queue-sequence-emails failed:", nurtureRes.status, await nurtureRes.text());
        }
      } catch (nurtureErr) {
        console.error("Failed to queue nurture sequence:", nurtureErr);
      }
    }

    console.log("Analysis complete:", analysis.overallScore);

    return new Response(
      JSON.stringify({ analysis, prospectId, reportToken }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error in analyze-website function:", error);

    try {
      await supabase.from("automation_alerts").insert({
        alert_type: "function_error",
        severity: "error",
        title: "Error in analyze-website",
        message: error instanceof Error ? error.message : "Unknown error",
        source: "analyze-website",
        metadata: {
          function_name: "analyze-website",
          client_id: null,
          error_message: error instanceof Error ? error.message : "Unknown error",
          timestamp: new Date().toISOString(),
        },
      });
    } catch (_alertErr) {
      console.error("Failed to log alert:", _alertErr);
    }

    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Analysis failed" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
