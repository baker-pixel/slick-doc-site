import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { logActivity } from "../_shared/core/activityLog.ts";
import { sendViaClientEmail, getClientSmtpSender, isResonantSender } from "../_shared/client/clientEmailSend.ts";
import { checkPipelineAuth } from "../_shared/core/auth.ts";
import { decideProspectGate, repairPreferencesLinks } from "../_shared/outreach/outreachEmail.ts";
import { clearAuthFailures, isMailboxAuthError, recordAuthFailure } from "../_shared/outreach/mailboxHealth.ts";
import { tierPolicy } from "../_shared/billing/tierPolicy.ts";
import { deterministicUuid, queueSendKey, sendWithIdempotency } from "../_shared/outreach/idempotentSend.ts";

const resendApiKey = Deno.env.get("RESEND_API_KEY") ?? "";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(supabaseUrl, supabaseServiceKey);

// A missing resumeToken (e.g. inactive_lead sequences carry none) must not render as the literal "undefined" in a link.
const validToken = (t: unknown): t is string => typeof t === "string" && t.length > 0 && t !== "undefined" && t !== "null";
const reportUrl = (t: unknown) => validToken(t) ? `https://orangedoormarketing.com/dashboard/${t}` : "https://orangedoormarketing.com/gap-analysis";
const resumeUrl = (t: unknown) => validToken(t) ? `https://orangedoormarketing.com/gap-analysis?token=${t}` : "https://orangedoormarketing.com/gap-analysis";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Common timezones with display names
const TIMEZONES = [
  { value: "America/New_York", label: "Eastern (ET)" },
  { value: "America/Chicago", label: "Central (CT)" },
  { value: "America/Denver", label: "Mountain (MT)" },
  { value: "America/Los_Angeles", label: "Pacific (PT)" },
  { value: "America/Phoenix", label: "Arizona (AZ)" },
  { value: "America/Anchorage", label: "Alaska (AKT)" },
  { value: "Pacific/Honolulu", label: "Hawaii (HST)" },
  { value: "UTC", label: "UTC" },
];

// Optimal send times based on industry research (in recipient's local time)
const OPTIMAL_SEND_WINDOWS = {
  business: { hours: [10, 14], days: [2, 3, 4] }, // Tue-Thu, 10am or 2pm
  consumer: { hours: [9, 19], days: [2, 4, 6] }, // Tue, Thu, Sat
  default: { hours: [10], days: [2, 3, 4] }
};

// Get timezone offset in minutes
function getTimezoneOffset(timezone: string): number {
  try {
    const now = new Date();
    const utcTime = now.getTime();
    const localTime = new Date(now.toLocaleString("en-US", { timeZone: timezone }));
    return Math.round((localTime.getTime() - utcTime) / 60000);
  } catch {
    return -300; // Default to EST (-5 hours)
  }
}

// Check if current time is within optimal send window for timezone
function isOptimalSendTime(timezone: string, emailType: string = "default"): boolean {
  const now = new Date();
  const localTime = new Date(now.toLocaleString("en-US", { timeZone: timezone }));
  const hour = localTime.getHours();
  const day = localTime.getDay(); // 0 = Sunday

  const window = OPTIMAL_SEND_WINDOWS[emailType as keyof typeof OPTIMAL_SEND_WINDOWS] || OPTIMAL_SEND_WINDOWS.default;
  
  const isOptimalHour = window.hours.some(h => Math.abs(hour - h) <= 1);
  const isOptimalDay = window.days.includes(day);
  
  return isOptimalHour && isOptimalDay;
}

// Calculate next optimal send time
function getNextOptimalSendTime(timezone: string, emailType: string = "default"): Date {
  const window = OPTIMAL_SEND_WINDOWS[emailType as keyof typeof OPTIMAL_SEND_WINDOWS] || OPTIMAL_SEND_WINDOWS.default;
  const now = new Date();
  const localNow = new Date(now.toLocaleString("en-US", { timeZone: timezone }));
  
  // Try to find next optimal slot
  for (let daysAhead = 0; daysAhead < 7; daysAhead++) {
    const checkDate = new Date(localNow);
    checkDate.setDate(checkDate.getDate() + daysAhead);
    const dayOfWeek = checkDate.getDay();
    
    if (window.days.includes(dayOfWeek)) {
      for (const hour of window.hours) {
        const potentialTime = new Date(checkDate);
        potentialTime.setHours(hour, 0, 0, 0);
        
        // If this time is in the future, use it
        if (daysAhead > 0 || potentialTime > localNow) {
          // Convert back to UTC for storage
          const offset = getTimezoneOffset(timezone);
          return new Date(potentialTime.getTime() - offset * 60000);
        }
      }
    }
  }
  
  // Fallback: next day at 10am in recipient's timezone
  const fallback = new Date(localNow);
  fallback.setDate(fallback.getDate() + 1);
  fallback.setHours(10, 0, 0, 0);
  const offset = getTimezoneOffset(timezone);
  return new Date(fallback.getTime() - offset * 60000);
}

// Helper to add tracking pixel to HTML
function addTrackingPixel(html: string, trackingId: string, supabaseUrl: string): string {
  const pixelUrl = `${supabaseUrl}/functions/v1/track-open?tid=${trackingId}`;
  const pixel = `<img src="${pixelUrl}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;" />`;
  
  // Add pixel before closing body tag or at the end
  if (html.includes("</body>")) {
    return html.replace("</body>", `${pixel}</body>`);
  }
  return html + pixel;
}

// Helper to wrap links with tracking
function wrapLinksWithTracking(html: string, trackingId: string, supabaseUrl: string): string {
  const trackClickUrl = `${supabaseUrl}/functions/v1/track-click`;
  
  // Match href attributes with URLs
  const linkRegex = /href="(https?:\/\/[^"]+)"/g;
  
  return html.replace(linkRegex, (match, url) => {
    // Don't track unsubscribe links or already tracked links
    if (url.includes("unsubscribe") || url.includes("track-click") || url.includes("email-preferences")) {
      return match;
    }
    const trackedUrl = `${trackClickUrl}?tid=${trackingId}&url=${encodeURIComponent(url)}`;
    return `href="${trackedUrl}"`;
  });
}

// Helper to add unsubscribe footer
function addUnsubscribeFooter(html: string, email: string, supabaseUrl: string): string {
  const token = btoa(email);
  // Opens the site page with unsub=1, which unsubscribes on load and confirms.
  // (The edge function returns HTML, which Supabase serves as plain text.)
  const unsubscribeUrl = `https://orangedoormarketing.com/email-preferences?email=${encodeURIComponent(email)}&token=${token}&unsub=1`;
  const preferencesUrl = `https://orangedoormarketing.com/email-preferences?email=${encodeURIComponent(email)}&token=${token}`;
  
  const footer = `
    <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #e5e7eb; text-align: center; font-size: 12px; color: #9ca3af;">
      <p>You're receiving this email because you interacted with Orange Door Marketing.</p>
      <p>
        <a href="${preferencesUrl}" style="color: #6b7280; text-decoration: underline;">Manage Preferences</a>
        &nbsp;|&nbsp;
        <a href="${unsubscribeUrl}" style="color: #6b7280; text-decoration: underline;">Unsubscribe</a>
      </p>
      <p style="margin-top: 10px;">Orange Door Marketing • Knoxville, TN</p>
    </div>
  `;
  
  // Add footer before closing body tag or at the end
  if (html.includes("</body>")) {
    return html.replace("</body>", `${footer}</body>`);
  }
  if (html.includes("</div>")) {
    // Find the last closing div and add after it
    const lastDivIndex = html.lastIndexOf("</div>");
    return html.slice(0, lastDivIndex + 6) + footer + html.slice(lastDivIndex + 6);
  }
  return html + footer;
}

// Cold outreach is sent on behalf of a client, so the generic Orange Door
// footer ("you interacted with Orange Door Marketing") is wrong for it: the
// recipient never did, and it misidentifies the sender. Identify the actual
// sender instead and keep a working, tokenized unsubscribe link.
function addOutreachFooter(
  html: string,
  email: string,
  supabaseUrl: string,
  senderName: string,
  senderSite?: string | null,
): string {
  const token = btoa(email);
  // Opens the site page with unsub=1, which unsubscribes on load and confirms.
  // (The edge function returns HTML, which Supabase serves as plain text.)
  const unsubscribeUrl = `https://orangedoormarketing.com/email-preferences?email=${encodeURIComponent(email)}&token=${token}&unsub=1`;
  const safeName = senderName.replace(/[<>&"]/g, "");
  const site = senderSite ? ` (${senderSite.replace(/[<>&"]/g, "")})` : "";
  const footer = `
    <p style="margin-top:24px;font-size:12px;color:#9ca3af;">
      Sent on behalf of ${safeName}${site}. Not interested?
      <a href="${unsubscribeUrl}" style="color:#6b7280;text-decoration:underline;">Unsubscribe</a>.
    </p>`;
  if (html.includes("</body>")) return html.replace("</body>", `${footer}</body>`);
  return html + footer;
}

// Helper to check if email is unsubscribed
async function isUnsubscribed(email: string, supabase: any): Promise<boolean> {
  const { data } = await supabase
    .from("email_preferences")
    .select("subscribed, preferences")
    .eq("email", email.toLowerCase())
    .single();
  
  if (!data) return false; // No record means subscribed by default
  return !data.subscribed;
}

// Email templates
const templates: Record<string, (data: any) => { subject: string; html: string }> = {
  immediate_report: (data) => ({
    subject: "Your SYSTEM Gap Report is Ready!",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #F97316;">Hi ${data.firstName}!</h1>
        <p>Great news - your personalized SYSTEM Gap Report is ready.</p>
        <p>We've analyzed your responses and identified key opportunities to strengthen your digital marketing.</p>
        <p><strong>What happens next?</strong></p>
        <ul>
          <li>Review your customized report</li>
          <li>See where you're excelling and where there's room to grow</li>
          <li>Get actionable recommendations tailored to ${data.businessName}</li>
        </ul>
        <p style="margin: 30px 0;">
          <a href="${reportUrl(data.resumeToken)}"
             style="background: #F97316; color: white; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold;">
            View Your Report
          </a>
        </p>
        <p style="color: #666;">Questions? Just reply to this email - we read every one.</p>
        <p>— The Orange Door Team</p>
      </div>
    `
  }),
  
  followup_1: (data) => ({
    subject: "Did you have a chance to review your report?",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #F97316;">Hi ${data.firstName},</h1>
        <p>Just checking in - did you get a chance to review your SYSTEM Gap Report?</p>
        <p>I know you're busy running ${data.businessName}, so I wanted to highlight the most important finding:</p>
        <p style="background: #FFF7ED; padding: 20px; border-left: 4px solid #F97316;">
          <strong>Your biggest opportunity:</strong> Based on your responses, focusing on your lead nurturing system could have the fastest impact on your revenue.
        </p>
        <p>If you have 15 minutes this week, I'd love to walk you through the report and answer any questions.</p>
        <p style="margin: 30px 0;">
          <a href="https://orangedoormarketing.com/schedule" 
             style="background: #F97316; color: white; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold;">
            Schedule a Quick Call
          </a>
        </p>
        <p>— The Orange Door Team</p>
      </div>
    `
  }),
  
  followup_2: (data) => ({
    subject: "Quick question about your marketing goals",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #F97316;">${data.firstName}, quick question...</h1>
        <p>I've been thinking about ${data.businessName}'s marketing situation.</p>
        <p>When you filled out the gap analysis, you mentioned you're looking to improve your digital presence. I'm curious:</p>
        <p style="font-style: italic; color: #666;">What's the #1 thing holding you back from getting more customers right now?</p>
        <p>Hit reply and let me know - I read every email personally and might have some ideas that could help.</p>
        <p>— Jason @ Orange Door</p>
      </div>
    `
  }),
  
  followup_3: (data) => ({
    subject: "Ready to take the next step?",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #F97316;">Hi ${data.firstName},</h1>
        <p>It's been about a week since you completed your SYSTEM Gap Report.</p>
        <p>I wanted to reach out one more time because I genuinely believe we can help ${data.businessName} grow.</p>
        <p><strong>Here's what working with Orange Door looks like:</strong></p>
        <ul>
          <li>✅ We handle EVERYTHING - you focus on your business</li>
          <li>✅ No long-term contracts - results speak for themselves</li>
          <li>✅ Local East Tennessee team who understands your market</li>
        </ul>
        <p>If you're ready to stop doing marketing yourself and start seeing real results, let's talk.</p>
        <p style="margin: 30px 0;">
          <a href="https://orangedoormarketing.com/schedule" 
             style="background: #F97316; color: white; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold;">
            Let's Talk
          </a>
        </p>
        <p>No pressure - if now isn't the right time, I understand. But when you're ready, we'll be here.</p>
        <p>— Jason @ Orange Door</p>
      </div>
    `
  }),
  
  resume_reminder_1: (data) => ({
    subject: "Your gap analysis is waiting for you",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #F97316;">Hi ${data.firstName}!</h1>
        <p>I noticed you started a SYSTEM Gap Analysis for ${data.businessName} but didn't finish.</p>
        <p>No worries - life gets busy! Your progress is saved, and you can pick up right where you left off.</p>
        <p><strong>You were ${data.progress}% complete.</strong></p>
        <p style="margin: 30px 0;">
          <a href="${resumeUrl(data.resumeToken)}" 
             style="background: #F97316; color: white; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold;">
            Continue Your Analysis
          </a>
        </p>
        <p style="color: #666;">The full analysis takes about 10 minutes and gives you a complete picture of where your marketing stands.</p>
        <p>— The Orange Door Team</p>
      </div>
    `
  }),
  
  resume_reminder_2: (data) => ({
    subject: "Don't lose your progress!",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #F97316;">Last chance, ${data.firstName}!</h1>
        <p>Your partially completed gap analysis for ${data.businessName} is still waiting.</p>
        <p>You were ${data.progress}% of the way through - it would be a shame to lose that progress!</p>
        <p style="background: #FFF7ED; padding: 20px; border-left: 4px solid #F97316;">
          <strong>What you'll get:</strong> A personalized report showing exactly where your marketing is strong and where there's opportunity to improve.
        </p>
        <p style="margin: 30px 0;">
          <a href="${resumeUrl(data.resumeToken)}" 
             style="background: #F97316; color: white; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold;">
            Finish Your Analysis
          </a>
        </p>
        <p>— The Orange Door Team</p>
      </div>
    `
  }),
  
  contact_immediate: (data) => ({
    subject: "Thanks for reaching out!",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #F97316;">Hi ${data.firstName}!</h1>
        <p>Thanks for reaching out to Orange Door Marketing. We received your message and will get back to you within 24 hours.</p>
        <p>In the meantime, here are a few resources you might find helpful:</p>
        <ul>
          <li><a href="https://orangedoormarketing.com/gap-analysis">Take our free SYSTEM Gap Analysis</a></li>
          <li><a href="https://orangedoormarketing.com/system">Learn about our done-for-you marketing system</a></li>
        </ul>
        <p>Talk soon!</p>
        <p>— The Orange Door Team</p>
      </div>
    `
  }),
  
  contact_followup: (data) => ({
    subject: "Following up on your inquiry",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #F97316;">Hi ${data.firstName},</h1>
        <p>I wanted to follow up on your recent inquiry to Orange Door Marketing.</p>
        <p>If you haven't had a chance to connect with us yet, I'd love to schedule a quick call to learn more about ${data.businessName || 'your business'} and how we might be able to help.</p>
        <p style="margin: 30px 0;">
          <a href="https://orangedoormarketing.com/schedule" 
             style="background: #F97316; color: white; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold;">
            Schedule a Call
          </a>
        </p>
        <p>Looking forward to connecting!</p>
        <p>— Jason @ Orange Door</p>
      </div>
    `
  })
};

const MAX_SENDS_PER_RUN = 50;
// One client's backlog (e.g. an uploaded list) may use at most this many of the
// run's slots, so it cannot starve every other client's outreach.
const MAX_SENDS_PER_CLIENT_PER_RUN = 25;
const STALE_CLAIM_MINUTES = 30;
const MAX_REAPS = 2;

const handler = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Cron (x-internal-secret), service key, or an admin -- never a bare anon key.
  if (!(await checkPipelineAuth(req, supabase as any, null))) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {

    console.log("Processing email queue...");

    // Recover rows a crashed/killed run left in "processing" (claimed, never
    // finished). Only rows with a claimed_at stamp are considered, so nothing
    // can be resurrected blindly.
    await reapStaleClaims();

    // Clients whose mailbox is rejecting its login. Their rows are left out of the
    // query, so a large held backlog cannot fill the batch and starve other clients.
    const { data: pausedRows, error: pausedError } = await supabase
      .from("client_oauth_tokens")
      .select("client_id")
      .eq("platform", "smtp")
      .not("token_metadata->>paused_at", "is", null);
    if (pausedError) throw pausedError;
    const pausedMailboxes = new Set<string>((pausedRows || []).map((r: any) => r.client_id));

    // Get pending emails that are due, oldest first so a step never overtakes
    // an earlier one. Fetch more than we will send: held rows (paused client /
    // paused prospect) stay pending and must not starve everything behind them.
    let dueQuery = supabase
      .from("email_queue")
      .select("*")
      .eq("status", "pending")
      .lte("scheduled_for", new Date().toISOString())
      // Sequences a client asked to review first stay put until approved or the hold lapses.
      .or(`hold_until.is.null,hold_until.lte.${new Date().toISOString()}`)
      .order("scheduled_for", { ascending: true })
      .limit(200);
    if (pausedMailboxes.size) {
      dueQuery = dueQuery.or(`metadata->>client_id.is.null,metadata->>client_id.not.in.(${[...pausedMailboxes].join(",")})`);
    }
    const { data: pendingEmails, error: fetchError } = await dueQuery;

    if (fetchError) {
      console.error("Error fetching pending emails:", fetchError);
      throw fetchError;
    }

    console.log(`Found ${pendingEmails?.length || 0} emails to process`);

    // A paused client (client_accounts.status = 'paused') should not have
    // already-queued prospect outreach fire out from under them -- skip and
    // leave the row "pending" so it resumes once unpaused. Only prospect_outreach
    // rows carry metadata.client_id; every other email type (gap-analysis
    // followups, contact-form replies, etc.) isn't tied to a pausable client.
    const dueClientIds = [...new Set(
      (pendingEmails || [])
        .map((e: any) => (e.metadata as Record<string, unknown> | null)?.client_id)
        .filter((id): id is string => typeof id === "string"),
    )];
    const { data: dueClients } = dueClientIds.length
      ? await supabase.from("client_accounts").select("id, status, business_name, email, website_url, tier").in("id", dueClientIds)
      : { data: [] };
    const clientById = new Map<string, { status: string; business_name: string; email: string | null; website_url: string | null; tier: string | null }>(
      (dueClients || []).map((c: any) => [c.id, c]),
    );
    const pausedClientIds = new Set((dueClients || []).filter((c: any) => c.status !== "active").map((c: any) => c.id));

    // Lead outreach must NEVER go out from the shared sender. Only clients with
    // a saved SMTP mailbox may send; everyone else's outreach rows are held.
    const { data: smtpRows } = dueClientIds.length
      ? await supabase.from("client_oauth_tokens").select("client_id, token_metadata").eq("platform", "smtp").in("client_id", dueClientIds)
      : { data: [] };
    const smtpClientIds = new Set((smtpRows || []).map((r: any) => r.client_id));
    const failingMailboxes = new Set((smtpRows || []).filter((r: any) => r.token_metadata?.auth_failures).map((r: any) => r.client_id));
    // Prospects whose later steps were just pushed back; their in-memory rows are stale.
    const shiftedProspects = new Set<string>();

    // Live status of every prospect these steps belong to (one query).
    const dueProspectIds = [...new Set(
      (pendingEmails || [])
        .map((e: any) => (e.metadata as Record<string, unknown> | null)?.prospect_id)
        .filter((id): id is string => typeof id === "string"),
    )];
    let dueProspects: any[] | null = [];
    let prospectLookupFailed = false;
    if (dueProspectIds.length) {
      let res: { data: any[] | null; error: { code?: string; message: string } | null } = await supabase
        .from("prospects").select("id, status, drip_step, campaign_id").in("id", dueProspectIds);
      // 42703 = campaign_id not migrated yet: look up without it (no campaigns exist yet either).
      if (res.error?.code === "42703") {
        res = await supabase.from("prospects").select("id, status, drip_step").in("id", dueProspectIds);
      }
      if (res.error) {
        // An empty map would make decideProspectGate cancel every outreach step
        // as "prospect no longer exists". A failed lookup must hold, not cancel.
        prospectLookupFailed = true;
        console.error("Prospect lookup for due emails failed; holding prospect steps this run:", res.error.message);
      }
      dueProspects = res.data;
    }
    const prospectById = new Map<string, { status: string; drip_step: number | null; campaign_id: string | null }>(
      (dueProspects || []).map((p: any) => [p.id, p]),
    );

    // Paused/archived campaigns hold their queued steps (they resume with the
    // campaign). Rows stay pending, same as a paused prospect.
    const dueCampaignIds = [...new Set((dueProspects || []).map((p: any) => p.campaign_id).filter(Boolean))] as string[];
    const { data: dueCampaigns } = dueCampaignIds.length
      ? await supabase.from("prospect_campaigns").select("id, status").in("id", dueCampaignIds)
      : { data: [] };
    const campaignStatusById = new Map<string, string>((dueCampaigns || []).map((c: any) => [c.id, c.status]));

    // Rolling 24h send cap per client mailbox. A personal/workspace SMTP
    // mailbox that cold-sends in bulk gets throttled or blocked, which would
    // take down the client's real email too. cap <= 0 means "not capped" so an
    // unexpected tier never silently blocks existing queued mail.
    const sinceDay = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const capByClient = new Map<string, number>();
    const sentRecentlyByClient = new Map<string, number>();
    for (const cid of dueClientIds) {
      capByClient.set(cid, tierPolicy(clientById.get(cid)?.tier).prospect.dailySendCap);
      const { count } = await supabase
        .from("email_queue")
        .select("id", { count: "exact", head: true })
        .eq("status", "sent")
        .gte("sent_at", sinceDay)
        .filter("metadata->>client_id", "eq", cid);
      sentRecentlyByClient.set(cid, count ?? 0);
    }
    const attemptedByClient = new Map<string, number>();

    const results = [];

    let attempted = 0;
    for (const email of pendingEmails || []) {
      if (attempted >= MAX_SENDS_PER_RUN) break;
      const emailClientId = (email.metadata as Record<string, unknown> | null)?.client_id as string | undefined;
      if (emailClientId && pausedClientIds.has(emailClientId)) {
        results.push({ id: email.id, status: "skipped", reason: "client_paused" });
        continue;
      }

      if (emailClientId && !smtpClientIds.has(emailClientId)) {
        results.push({ id: email.id, status: "skipped", reason: "no_smtp_mailbox" });
        continue;
      }

      if (emailClientId && pausedMailboxes.has(emailClientId)) {
        results.push({ id: email.id, status: "skipped", reason: "mailbox_paused" });
        continue;
      }

      // Prospect gate (outreach steps only).
      const gateMeta = email.metadata as Record<string, unknown> | null;
      const gateProspectId = typeof gateMeta?.prospect_id === "string" ? gateMeta.prospect_id : null;
      if (gateProspectId) {
        if (shiftedProspects.has(gateProspectId)) {
          results.push({ id: email.id, status: "skipped", reason: "follows_late_step" });
          continue;
        }
        if (prospectLookupFailed) {
          results.push({ id: email.id, status: "skipped", reason: "prospect_lookup_failed" });
          continue;
        }
        const campaignId = prospectById.get(gateProspectId)?.campaign_id;
        if (campaignId && campaignStatusById.get(campaignId) !== "active") {
          results.push({ id: email.id, status: "skipped", reason: "campaign_not_active" });
          continue;
        }
        const stepNo = typeof gateMeta?.drip_step === "number" ? gateMeta.drip_step : null;
        const gate = decideProspectGate(prospectById.get(gateProspectId), stepNo);
        if (gate.action === "hold") {
          results.push({ id: email.id, status: "skipped", reason: gate.reason });
          continue;
        }
        if (gate.action === "cancel") {
          await supabase
            .from("email_queue")
            .update({ status: "cancelled", error_message: `Not sent: ${gate.reason}` })
            .eq("id", email.id)
            .eq("status", "pending");
          results.push({ id: email.id, status: "cancelled", reason: gate.reason });
          continue;
        }
      }

      if (emailClientId) {
        const cap = capByClient.get(emailClientId) ?? 0;
        const usedThisRun = attemptedByClient.get(emailClientId) ?? 0;
        if (cap > 0 && (sentRecentlyByClient.get(emailClientId) ?? 0) + usedThisRun >= cap) {
          results.push({ id: email.id, status: "skipped", reason: "daily_send_cap" });
          continue;
        }
        if (usedThisRun >= MAX_SENDS_PER_CLIENT_PER_RUN) {
          results.push({ id: email.id, status: "skipped", reason: "client_run_limit" });
          continue;
        }
        attemptedByClient.set(emailClientId, usedThisRun + 1);
      }

      attempted++;
      // Id of the email_logs row written BEFORE the send (see "Record the attempt" below).
      let sendLogId: string | null = null;
      try {
        // Atomically claim this email — prevents duplicate sends when two cron instances overlap.
        // claimed_at lets reapStaleClaims() recover the row if this run dies mid-send.
        let claimRes = await supabase
          .from("email_queue")
          .update({ status: "processing", claimed_at: new Date().toISOString() })
          .eq("id", email.id)
          .eq("status", "pending")
          .select("id")
          .maybeSingle();
        // Column not migrated yet (42703): claim without the stamp rather than
        // failing every claim and sending nothing.
        if (claimRes.error?.code === "42703") {
          claimRes = await supabase
            .from("email_queue")
            .update({ status: "processing" })
            .eq("id", email.id)
            .eq("status", "pending")
            .select("id")
            .maybeSingle();
        }
        const claimed = claimRes.data;

        if (!claimed) {
          console.log(`Email ${email.id} already claimed by another process, skipping`);
          continue;
        }

        // Check if recipient is unsubscribed
        const unsubscribed = await isUnsubscribed(email.recipient_email, supabase);
        if (unsubscribed) {
          console.log(`Skipping email to ${email.recipient_email} - unsubscribed`);
          await supabase
            .from("email_queue")
            .update({ status: "skipped", error_message: "Recipient unsubscribed" })
            .eq("id", email.id)
            .eq("status", "processing");
          results.push({ id: email.id, status: "skipped", reason: "unsubscribed" });
          continue;
        }

        console.log(`Sending email to ${email.recipient_email}: ${email.subject}`);

        // Tracking id derived from the row and its attempt number, NOT random: after a crash
        // the reaper re-queues the row and the retry must produce a byte-identical payload,
        // otherwise Resend's idempotency key answers 409 instead of de-duplicating the send.
        const attemptNo = Number((email.metadata as Record<string, unknown> | null)?.retry_count ?? 0) || 0;
        const trackingId = await deterministicUuid(`email-queue:${email.id}:r${attemptNo}`);

        // Add tracking pixel, wrap links, and add unsubscribe footer
        const outreachClient = emailClientId ? clientById.get(emailClientId) : undefined;
        let trackedHtml = repairPreferencesLinks(email.html_content, email.recipient_email);
        const skipPixel = emailClientId ? isResonantSender(await getClientSmtpSender(supabase, emailClientId)) : false;
        if (!skipPixel) trackedHtml = addTrackingPixel(trackedHtml, trackingId, supabaseUrl);
        trackedHtml = wrapLinksWithTracking(trackedHtml, trackingId, supabaseUrl);
        trackedHtml = emailClientId
          ? addOutreachFooter(trackedHtml, email.recipient_email, supabaseUrl, outreachClient?.business_name ?? "our team", outreachClient?.website_url)
          : addUnsubscribeFooter(trackedHtml, email.recipient_email, supabaseUrl);

        // RFC 8058 one-click unsubscribe headers (Gmail/Yahoo bulk-sender
        // rules). The unsubscribe fn acts on query params, so an empty-body
        // provider POST works.
        const oneClickUrl = `${supabaseUrl}/functions/v1/unsubscribe?email=${encodeURIComponent(email.recipient_email)}&token=${btoa(email.recipient_email)}&action=unsubscribe`;

        // Lead outreach (rows carrying a client_id) is sent ONLY through the
        // client's own connected SMTP mailbox -- never the shared Resend
        // sender. A failed SMTP send throws so the normal retry/backoff
        // path handles it instead of falling back to the shared address.
        const emailMeta = email.metadata as Record<string, unknown> | null;
        let sentVia: string = "resend";
        let resendId: string | null = null;

        // Record the attempt BEFORE sending (log-before-send). Previously the log row was
        // written after the send, so a crash in between left no trace and the reaper re-sent.
        // A retry of the same attempt reuses the row instead of adding a second one.
        {
          const { data: existingLog } = await supabase
            .from("email_logs")
            .select("id")
            .eq("tracking_id", trackingId)
            .eq("status", "sending")
            .maybeSingle();
          if (existingLog) {
            sendLogId = existingLog.id;
          } else {
            const { data: logRow, error: logErr } = await supabase
              .from("email_logs")
              .insert({
                recipient_email: email.recipient_email,
                subject: email.subject,
                status: "sending",
                tracking_id: trackingId,
                metadata: {
                  ...(emailMeta ?? {}),
                  queue_id: email.id,
                  via: emailMeta?.client_id ? "smtp" : "resend",
                  attempt: attemptNo,
                },
              })
              .select("id")
              .single();
            // No record, no send: an unrecorded send is exactly the duplicate-email bug.
            if (logErr || !logRow) throw new Error(`Could not record the send attempt, not sending: ${logErr?.message ?? "no row"}`);
            sendLogId = logRow.id;
          }
        }

        const clientSendResult = emailMeta?.client_id
          ? await sendViaClientEmail(supabase, emailMeta.client_id as string, {
              to: email.recipient_email,
              subject: email.subject,
              html: trackedHtml,
              listUnsubscribeUrl: oneClickUrl,
              trackingId,
            })
          : { sent: false };

        if (emailMeta?.client_id && !clientSendResult.sent) {
          throw new Error(`Outreach not sent: client SMTP send failed (${(clientSendResult as { error?: string }).error ?? "unknown"}); shared sender is disabled for outreach`);
        }

        if (clientSendResult.sent) {
          sentVia = clientSendResult.provider!;
        } else {
          // Idempotency-Key = row + retry count: a crash-retry (same key, same payload) is
          // answered by Resend without a second email; a known failure moves to a new key.
          // sendWithIdempotency throws on any non-2xx, so a rejected send is never "sent".
          const sent = await sendWithIdempotency({
            apiKey: resendApiKey,
            key: queueSendKey(email.id, attemptNo),
            payload: {
              from: Deno.env.get("EMAIL_FROM") || "Orange Door Marketing <hello@orangedoormarketing.com>",
              to: [email.recipient_email],
              subject: email.subject,
              html: trackedHtml,
              // Outreach goes out from the shared sender when the client has no
              // mailbox connected -- make sure a reply still reaches the client.
              ...(outreachClient?.email ? { reply_to: outreachClient.email } : {}),
              headers: {
                "List-Unsubscribe": `<${oneClickUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              },
            },
          });
          resendId = sent.id;
          console.log("Email sent via Resend:", sent.id);
        }

        // The email is out. Never throw from here: a throw would retry a sent email. A failed
        // write is logged loudly and left for the reaper, which trusts a 'sent' log row.
        const { error: logUpdErr } = await supabase
          .from("email_logs")
          .update({
            status: "sent",
            resend_id: resendId,
            metadata: { ...(emailMeta ?? {}), queue_id: email.id, via: emailMeta?.client_id ? "smtp" : "resend", sent_via: sentVia, attempt: attemptNo },
          })
          .eq("id", sendLogId!);
        if (logUpdErr) console.error(`email_logs update failed after a successful send (queue ${email.id}):`, logUpdErr.message);

        const { error: queueUpdErr } = await supabase
          .from("email_queue")
          .update({ status: "sent", sent_at: new Date().toISOString() })
          .eq("id", email.id)
          .eq("status", "processing");
        if (queueUpdErr) console.error(`email_queue update failed after a successful send (queue ${email.id}):`, queueUpdErr.message);

        if (emailClientId && failingMailboxes.delete(emailClientId)) await clearAuthFailures(supabase, emailClientId);

        // A step that went out more than a day late (held mailbox, paused campaign,
        // send cap) pushes the lead's later steps back by the same amount, so they
        // don't all arrive together.
        const lateMs = Date.now() - new Date(email.scheduled_for).getTime();
        if (gateProspectId && lateMs > 24 * 60 * 60 * 1000) {
          shiftedProspects.add(gateProspectId);
          const { data: later, error: laterErr } = await supabase
            .from("email_queue")
            .select("id, scheduled_for")
            .eq("status", "pending")
            .eq("metadata->>prospect_id", gateProspectId);
          if (laterErr) console.error(`Could not push back later steps for prospect ${gateProspectId}:`, laterErr.message);
          for (const row of later ?? []) {
            const { error } = await supabase.from("email_queue")
              .update({ scheduled_for: new Date(new Date(row.scheduled_for).getTime() + lateMs).toISOString() })
              .eq("id", row.id).eq("status", "pending");
            if (error) console.error(`Could not push back queued step ${row.id}:`, error.message);
          }
        }

        // Prospect-outreach sequence steps carry prospect_id/drip_step in
        // metadata (set by run-prospect-drip at enrollment time) -- this is
        // the one place that knows a step actually sent, so it's the right
        // place to advance drip_step, not enrollment time. Only advances
        // forward (>=), so re-processing or out-of-order delivery can't
        // regress it.
        const meta = email.metadata as Record<string, unknown> | null;
        if (meta?.prospect_id && typeof meta.drip_step === "number") {
          const { data: prospectRow } = await supabase
            .from("prospects")
            .select("drip_step, client_id")
            .eq("id", meta.prospect_id)
            .maybeSingle();
          if (prospectRow && meta.drip_step > (prospectRow.drip_step ?? 0)) {
            await supabase
              .from("prospects")
              .update({
                drip_step: meta.drip_step,
                ...(meta.is_final_step ? { status: "exhausted" } : {}),
              })
              .eq("id", meta.prospect_id);
          }
          if (prospectRow?.client_id) {
            await logActivity(supabase, prospectRow.client_id, {
              type: "prospect_outreach",
              title: `Outreach email sent (step ${meta.drip_step})`,
              description: email.subject,
              icon: "mail",
              metadata: { prospect_id: meta.prospect_id, drip_step: meta.drip_step },
            });
          }
        }

        results.push({ id: email.id, status: "sent" });
      } catch (emailError: any) {
        console.error(`Error sending email ${email.id}:`, emailError);

        // A rejected login is the mailbox's fault, not this email's: keep the email
        // queued without using up a retry.
        if (emailClientId && isMailboxAuthError(emailError.message)) {
          if (sendLogId) await supabase.from("email_logs").delete().eq("id", sendLogId).eq("status", "sending");
          await supabase.from("email_queue").update({
            status: "pending",
            scheduled_for: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
            error_message: `Held, mailbox rejected the login: ${emailError.message}`,
          }).eq("id", email.id).eq("status", "processing");
          failingMailboxes.add(emailClientId);
          const { paused, justPaused } = await recordAuthFailure(supabase, emailClientId, emailError.message);
          if (paused) pausedMailboxes.add(emailClientId);
          if (justPaused) {
            const name = clientById.get(emailClientId)?.business_name ?? emailClientId;
            const { error: alertErr } = await supabase.from("automation_alerts").insert({
              alert_type: "email_failure",
              severity: "high",
              title: `Outreach paused for ${name}: mailbox login rejected`,
              message: `${name}'s mailbox rejected the saved username or password. Queued outreach is held until they save a new app password or a test send succeeds. ${emailError.message}`,
              source: "process-email-queue",
              source_id: emailClientId,
            });
            if (alertErr) console.error("Could not raise the mailbox-paused alert:", alertErr.message);
          }
          results.push({ id: email.id, status: "held", reason: "mailbox_auth_failed" });
          continue;
        }

        const retryCount = ((email.metadata as any)?.retry_count || 0) + 1;
        const maxRetries = 3;
        // The attempt did not send: drop its 'sending' row for a retry (retries never wrote
        // log rows before), or turn it into the permanent 'failed' row below.
        const willRetry = retryCount < maxRetries;
        if (sendLogId && willRetry) {
          await supabase.from("email_logs").delete().eq("id", sendLogId).eq("status", "sending");
        }

        if (retryCount < maxRetries) {
          const backoffMinutes = 5 * Math.pow(3, retryCount - 1);
          const retryAt = new Date(Date.now() + backoffMinutes * 60 * 1000).toISOString();
          await supabase.from("email_queue").update({
            status: "pending",
            scheduled_for: retryAt,
            error_message: `Attempt ${retryCount} failed: ${emailError.message}. Retrying at ${retryAt}.`,
            metadata: { ...email.metadata, retry_count: retryCount },
          }).eq("id", email.id).eq("status", "processing");
          results.push({ id: email.id, status: "retrying", attempt: retryCount });
        } else {
          await supabase.from("email_queue").update({
            status: "failed",
            error_message: `All ${maxRetries} attempts failed. Last error: ${emailError.message}`,
            metadata: { ...email.metadata, retry_count: retryCount },
          }).eq("id", email.id).eq("status", "processing");
          const failedMeta = { ...email.metadata, error: emailError.message, retry_count: retryCount };
          if (sendLogId) {
            await supabase.from("email_logs").update({ status: "failed", metadata: failedMeta }).eq("id", sendLogId);
          } else {
            await supabase.from("email_logs").insert({
              recipient_email: email.recipient_email,
              subject: email.subject,
              status: "failed",
              metadata: failedMeta,
            });
          }
          await supabase.from("automation_alerts").insert({
            alert_type: "email_failure",
            severity: "error",
            title: "Email Permanently Failed",
            message: `Failed to send to ${email.recipient_email} after ${maxRetries} attempts: ${emailError.message}`,
            source: "process-email-queue",
            source_id: email.id,
            metadata: { subject: email.subject, error: emailError.message, retry_count: retryCount },
          });
          results.push({ id: email.id, status: "failed", error: emailError.message });
        }
      }
    }

    return new Response(JSON.stringify({ processed: results.length, results }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    console.error("Error in process-email-queue:", error);

    await supabase.from('automation_alerts').insert({
      alert_type: 'function_error',
      severity: 'error',
      title: `Error in process-email-queue`,
      message: error instanceof Error ? error.message : 'Unknown error',
      source: 'process-email-queue',
      metadata: {
        function_name: 'process-email-queue',
        client_id: null,
        error_message: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      },
    });
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
};

// Rows claimed ("processing") more than STALE_CLAIM_MINUTES ago belong to a run
// that died before finishing. If the send actually happened (an email_logs row
// for the same recipient+subject exists after the claim) close it out as sent;
// otherwise put it back in the queue, at most MAX_REAPS times, then fail loudly.
async function reapStaleClaims(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - STALE_CLAIM_MINUTES * 60 * 1000).toISOString();
    const { data: stale, error } = await supabase
      .from("email_queue")
      .select("id, recipient_email, subject, claimed_at, metadata")
      .eq("status", "processing")
      .not("claimed_at", "is", null)
      .lt("claimed_at", cutoff)
      .limit(50);
    if (error) {
      // 42703 = claimed_at column not migrated yet; nothing to reap.
      if (error.code !== "42703") console.error("reapStaleClaims fetch failed:", error.message);
      return;
    }
    for (const row of stale ?? []) {
      // Authoritative record: the log row the sender wrote BEFORE sending (metadata.queue_id).
      // 'sent'    -> the send finished, only the queue write was lost: close it out.
      // 'sending' -> died mid-send. Resend path: safe to re-queue, the Idempotency-Key makes a
      //              second attempt a no-op if the first went out. Client SMTP path: no such
      //              guarantee, so NEVER re-send; fail loudly for a human to check the mailbox.
      const { data: attempt } = await supabase
        .from("email_logs")
        .select("id, status, sent_at, metadata")
        .eq("metadata->>queue_id", row.id)
        // The Resend webhook later flips a sent row to delivered/bounced: all mean "it went out".
        .in("status", ["sent", "delivered", "bounced", "sending"])
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (attempt && attempt.status !== "sending") {
        await supabase.from("email_queue").update({ status: "sent", sent_at: attempt.sent_at })
          .eq("id", row.id).eq("status", "processing");
        continue;
      }
      if (attempt?.status === "sending" && (row.metadata as Record<string, unknown> | null)?.client_id) {
        await supabase.from("email_queue").update({
          status: "failed",
          error_message: "Send interrupted mid-flight via the client's own mailbox; it may or may not have been delivered. Not re-sent to avoid a duplicate -- check the mailbox.",
        }).eq("id", row.id).eq("status", "processing");
        await supabase.from("email_logs").update({ status: "failed" }).eq("id", attempt.id).eq("status", "sending");
        await supabase.from("automation_alerts").insert({
          alert_type: "email_failure",
          severity: "high",
          title: "Outreach send interrupted, delivery unknown",
          message: `Email to ${row.recipient_email} ("${row.subject}") was interrupted mid-send through the client mailbox. It was NOT re-sent. Check the sent folder before retrying.`,
          source: "process-email-queue",
          source_id: row.id,
        });
        continue;
      }
      // Rows enqueued/claimed before the log-before-send deploy have no queue_id log:
      // keep the old recipient+subject heuristic for them.
      const { data: log } = attempt ? { data: null } : await supabase
        .from("email_logs")
        .select("id, created_at")
        .eq("recipient_email", row.recipient_email)
        .eq("subject", row.subject)
        .gte("created_at", row.claimed_at)
        .limit(1)
        .maybeSingle();
      if (log) {
        await supabase.from("email_queue").update({ status: "sent", sent_at: log.created_at })
          .eq("id", row.id).eq("status", "processing");
        continue;
      }
      const reaps = ((row.metadata as any)?.reap_count ?? 0) + 1;
      if (reaps > MAX_REAPS) {
        await supabase.from("email_queue").update({
          status: "failed",
          error_message: `Stuck in processing ${reaps} times (worker died mid-send) -- needs manual review`,
        }).eq("id", row.id).eq("status", "processing");
        await supabase.from("automation_alerts").insert({
          alert_type: "email_failure",
          severity: "error",
          title: "Queued email repeatedly stuck in processing",
          message: `Email to ${row.recipient_email} ("${row.subject}") was claimed ${reaps} times and never finished.`,
          source: "process-email-queue",
          source_id: row.id,
        });
      } else {
        await supabase.from("email_queue").update({
          status: "pending",
          error_message: `Re-queued after stale claim (attempt ${reaps})`,
          metadata: { ...(row.metadata as Record<string, unknown> | null), reap_count: reaps },
        }).eq("id", row.id).eq("status", "processing");
        console.warn(`Re-queued stale email ${row.id} (attempt ${reaps})`);
      }
    }
  } catch (e) {
    console.error("reapStaleClaims error:", e instanceof Error ? e.message : e);
  }
}

serve(handler);
