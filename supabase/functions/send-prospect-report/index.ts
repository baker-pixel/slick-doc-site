import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { Resend } from "https://esm.sh/resend@2.0.0";
import { recommendTier, tierLabel } from "../_shared/billing/systemTier.ts";
import { emailLogo } from "../_shared/client/brandEmail.ts";
import { buildEvidence, READINESS_COLUMNS, readinessChecks, topPriorities, type ReadinessRow } from "../_shared/seo/reportEvidence.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const APP_URL = Deno.env.get("APP_URL") || "https://orangedoormarketing.com";

let resend: Resend;

interface ScoredCategory { score: number; findings: string[]; recommendations: string[]; }

interface AnalysisSnapshot {
  overallScore: number;
  seo: ScoredCategory;
  conversion: ScoredCategory;
  technical: ScoredCategory;
  engagement?: ScoredCategory;
  metrics?: ScoredCategory;
  quickWins?: { title: string; description: string }[];
  summary?: string;
  detectedStrengths?: string[];
  detectedGaps?: string[];
  measurement?: Parameters<typeof buildEvidence>[0];
}

interface ProspectData {
  name: string;
  email: string;
  website_url: string;
  gap_score: number | null;
  top_weaknesses: string[] | null;
  // Full analyze-website output -- see migration 20260819100203. Absent on
  // prospect rows created before that column existed; renderProspectPdf
  // falls back to a thinner report (just the headline score + weaknesses)
  // for those rather than crashing or showing fabricated zeros.
  analysis_snapshot: AnalysisSnapshot | null;
  report_token: string;
}

// --- Same status/priority mapping ReportConfig.ts uses for the web report and the
// server-rendered PDF, duplicated here since Deno edge functions can't import the
// site's TSX/React source. Keep in sync with src/components/report/ReportConfig.ts
// and src/pages/marketing/QuickAnalysis.tsx (buildCategoryScores/computeOverallScore) --
// this must produce the same numbers for the same scan. ---

function scoreToStatus(score: number): "Strong" | "Moderate" | "Weak" | "Critical" {
  if (score >= 70) return "Strong";
  if (score >= 50) return "Moderate";
  if (score >= 30) return "Weak";
  return "Critical";
}

function getTierLabel(score: number): string {
  return tierLabel(recommendTier(score));
}

const LOCKED_SYSTEM_CATEGORIES = [
  { label: "Sequence & Nurture", reason: "Answer a few quick questions on your online report to unlock this. Follow-up setup isn't visible from a website scan." },
  { label: "Transaction Activation", reason: "Answer a few quick questions on your online report to unlock this. Response time and close rate aren't visible from a website scan." },
];

// --- PDF: rendered server-side from the exact same <ReportView> component tree the
// web report and the manual "Download PDF" button use (api/render-report-pdf.ts),
// instead of the old hand-drawn pdf-lib PDF that had its own divergent layout/colors. ---

async function renderProspectPdf(prospect: ProspectData, readiness?: ReadinessRow | null): Promise<Uint8Array> {
  const domain = prospect.website_url?.replace(/^https?:\/\//, "").replace(/\/$/, "") || "";
  const snapshot = prospect.analysis_snapshot;

  const reportData = snapshot
    ? (() => {
        const searchVisibilityScore = Math.round((snapshot.seo.score + snapshot.technical.score) / 2);
        const scored = [
          { label: "Search & Visibility", score: searchVisibilityScore, status: scoreToStatus(searchVisibilityScore) },
          { label: "Yield Optimization", score: snapshot.conversion.score, status: scoreToStatus(snapshot.conversion.score) },
          ...(snapshot.engagement ? [{ label: "Engagement & Retention", score: snapshot.engagement.score, status: scoreToStatus(snapshot.engagement.score) }] : []),
          ...(snapshot.metrics ? [{ label: "Metrics & Improvement", score: snapshot.metrics.score, status: scoreToStatus(snapshot.metrics.score) }] : []),
        ];
        const overallScore = Math.round(scored.reduce((sum, c) => sum + c.score, 0) / scored.length);
        const gaps = snapshot.detectedGaps?.length
          ? snapshot.detectedGaps
          : [...snapshot.seo.recommendations.slice(0, 1), ...snapshot.conversion.recommendations.slice(0, 1), ...snapshot.technical.recommendations.slice(0, 1)];

        return {
          businessName: domain, // not the visitor's name
          clientDomain: domain,
          reportDate: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
          overallScore,
          executiveSummary: snapshot.summary,
          evidence: buildEvidence(snapshot.measurement),
          categoryScores: [
            ...scored,
            ...LOCKED_SYSTEM_CATEGORIES.map((c) => ({ label: c.label, score: 0, status: "Critical" as const, locked: true, lockedReason: c.reason })),
          ],
          strengths: (snapshot.detectedStrengths?.length ? snapshot.detectedStrengths : snapshot.seo.findings).slice(0, 4),
          gaps: gaps.slice(0, 4),
          actions: topPriorities(snapshot.measurement).length
            ? topPriorities(snapshot.measurement)
            : (snapshot.quickWins ?? []).slice(0, 3).map((w) => ({ title: w.title, description: w.description, tag: "Quick Win" as const })),
        };
      })()
    : {
        // Legacy fallback for a prospect scanned before analysis_snapshot existed --
        // best-effort single headline number, no per-category breakdown to show.
        businessName: domain, // not the visitor's name
        clientDomain: domain,
        reportDate: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
        overallScore: prospect.gap_score ?? 0,
        categoryScores: [] as { label: string; score: number; status: "Strong" | "Moderate" | "Weak" | "Critical" }[],
        strengths: [] as string[],
        gaps: prospect.top_weaknesses ?? [],
        actions: [] as { title: string; description: string; tag: "Quick Win" }[],
      };

  const res = await fetch(`${APP_URL}/api/render-report-pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...reportData,
      aiReadinessScore: readiness?.total_score,
      readinessChecks: readiness ? readinessChecks(readiness) : undefined,
    }),
  });
  if (!res.ok) {
    throw new Error(`render-report-pdf failed: ${res.status} ${await res.text()}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

// Chunked to avoid blowing the call stack with String.fromCharCode(...bytes) on a
// multi-page rendered PDF (the old 4-page pdf-lib PDF was small enough to get away with it).
function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 8192;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

// --- Email: a short, aesthetic transactional email that points to the attached PDF
// instead of re-rendering the report inline. ---

function buildEmailHtml(prospect: ProspectData): string {
  const firstName = prospect.name?.split(" ")[0] || "there";
  const domain = prospect.website_url?.replace(/^https?:\/\//, "").replace(/\/$/, "") || "";
  const score = prospect.gap_score;
  const tierLabel = score != null ? getTierLabel(score) : "Growth";

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your Website Marketing Report</title></head>
<body style="margin:0;padding:0;background:#F0EBE2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
<div style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(26,20,16,0.08);">

  <!-- Top accent bar -->
  <div style="height:4px;background:linear-gradient(90deg,#E8521A,#F97316);"></div>

  <!-- Header -->
  <div style="background:#1A1410;padding:32px 40px;">
    ${emailLogo(true)}
  </div>

  <!-- Body -->
  <div style="padding:40px;">
    <p style="font-size:18px;color:#1A1410;margin:0 0 16px;font-weight:600;">Hi ${firstName}, this is Orange Door 👋</p>
    <p style="font-size:15px;color:#5B4C42;line-height:1.7;margin:0 0 24px;">
      We just finished analyzing <strong style="color:#1A1410;">${domain}</strong>. Your full, personalized marketing
      check-up — score, findings, and a prioritized action plan — is ready${score != null ? `, and we'd recommend the <strong style="color:#1A1410;">${tierLabel}</strong> track based on where you're at` : ""}.
    </p>

    <!-- Attachment callout -->
    <div style="background:#FAF7F2;border:1px solid #F0EBE2;border-radius:12px;padding:18px 20px;margin-bottom:28px;">
      <table cellpadding="0" cellspacing="0" width="100%"><tr>
        <td style="width:44px;">
          <div style="width:40px;height:40px;border-radius:10px;background:linear-gradient(135deg,#E8521A,#F97316);text-align:center;line-height:40px;font-size:18px;">📄</div>
        </td>
        <td style="padding-left:14px;">
          <div style="font-size:14px;font-weight:600;color:#1A1410;">Website-Marketing-Report.pdf</div>
          <div style="font-size:12px;color:#8A7A6D;margin-top:2px;">Your full report is attached to this email</div>
        </td>
      </tr></table>
    </div>

    <!-- Primary CTA: the online report (always resolves -- unguessable token, friendly fallback page).
         link-check-ok: prospects.report_token is NOT NULL with a default, so it is never missing. -->
    <div style="text-align:center;margin:8px 0 14px;">
      <a href="${APP_URL}/quick-report/${prospect.report_token}" style="display:inline-block;padding:16px 40px;background:linear-gradient(135deg,#E8521A,#F97316);color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;font-size:16px;letter-spacing:0.5px;font-family:Georgia,'Times New Roman',serif;">View My Report Online</a>
    </div>
    <div style="text-align:center;margin:0 0 28px;">
      <a href="${APP_URL}/schedule" style="font-size:14px;color:#E8521A;text-decoration:underline;font-weight:600;">or book my free strategy call</a>
    </div>

    <p style="font-size:13px;color:#8A7A6D;line-height:1.7;text-align:center;margin:0;">
      We'll walk through your report together, answer any questions, and show you exactly how we'd close these
      gaps — no pressure, no obligation.
    </p>

    <div style="border-top:1px solid #F0EBE2;margin-top:32px;padding-top:24px;">
      <p style="font-size:14px;color:#5B4C42;margin:0;">
        Talk soon,<br><strong style="color:#1A1410;">The Orange Door Team</strong>
      </p>
    </div>
  </div>

  <!-- Footer -->
  <div style="background:#FAF7F2;padding:20px 40px;text-align:center;font-size:11px;color:#A0968C;border-top:1px solid #F0EBE2;">
    Orange Door Marketing · AI-Powered Marketing for Local Businesses
  </div>
</div>
</body></html>`;
}

// ── Handler ─────────────────────────────────────────────────────────────────

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Internal only: analyze-website calls this with the service key after a scan
  // is saved. It used to be public (prospectId only), so anyone holding an id
  // could trigger branded emails to that prospect.
  const bearer = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  if (!bearer || bearer !== Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let claimedProspectId: string | null = null;

  try {
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) throw new Error("RESEND_API_KEY is not configured");
    resend = new Resend(resendKey);

    const { prospectId } = await req.json();
    if (!prospectId) throw new Error("prospectId is required");

    // Atomically claim the send so a retry or double-call can't email twice.
    const { data: claimed, error: claimError } = await supabase
      .from("prospects")
      .update({ report_sent_at: new Date().toISOString() })
      .eq("id", prospectId)
      .is("report_sent_at", null)
      .not("analysis_snapshot", "is", null)
      .select("*")
      .maybeSingle();

    if (claimError) throw new Error(`Failed to claim report send: ${claimError.message}`);
    if (!claimed) {
      console.log(`send-prospect-report: skipping ${prospectId} (already sent, missing, or no analysis yet)`);
      return new Response(JSON.stringify({ success: true, skipped: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    claimedProspectId = prospectId;
    const prospect = claimed;

    console.log(`Rendering report PDF for ${prospect.email}...`);

    const { data: readiness } = await supabase
      .from("ai_readiness_scores")
      .select(READINESS_COLUMNS)
      .eq("prospect_id", prospectId)
      .maybeSingle();
    const pdfBytes = await renderProspectPdf(prospect as ProspectData, readiness as ReadinessRow | null);
    const pdfBase64 = uint8ToBase64(pdfBytes);
    console.log(`PDF rendered: ${pdfBytes.length} bytes`);

    const html = buildEmailHtml(prospect as ProspectData);

    const emailResponse = await resend.emails.send({
      from: Deno.env.get("EMAIL_FROM") || "Orange Door Marketing <hello@orangedoormarketing.com>",
      to: [prospect.email],
      subject: `Your free marketing report for ${prospect.website_url}`,
      html,
      attachments: [
        {
          filename: "Website-Marketing-Report.pdf",
          content: pdfBase64,
        },
      ],
    });

    console.log(`Report sent to ${prospect.email}:`, emailResponse);

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("send-prospect-report error:", error);

    // Release the claim so a later retry can send it.
    if (claimedProspectId) {
      await supabase.from("prospects").update({ report_sent_at: null }).eq("id", claimedProspectId);
    }
    try {
      await supabase.from("automation_alerts").insert({
        alert_type: "function_error",
        severity: "error",
        title: "Quick Analysis report email failed",
        message: error instanceof Error ? error.message : "Unknown error",
        source: "send-prospect-report",
        metadata: {
          function_name: "send-prospect-report",
          prospect_id: claimedProspectId,
          error_message: error instanceof Error ? error.message : "Unknown error",
          timestamp: new Date().toISOString(),
        },
      });
    } catch (alertErr) {
      console.error("Failed to log alert:", alertErr);
    }

    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
