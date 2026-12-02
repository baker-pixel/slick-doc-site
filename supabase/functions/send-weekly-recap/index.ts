import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { Resend } from "https://esm.sh/resend@2.0.0";
import { handleOptions, jsonResponse, errorResponse } from "../_shared/core/http.ts";
import { checkAdminAuth, requirePipelineAuth } from "../_shared/core/auth.ts";
import { logActivity } from "../_shared/core/activityLog.ts";
import { fetchGaWindow } from "../_shared/google/analyticsData.ts";

const resend = new Resend(Deno.env.get("RESEND_API_KEY"));

// Weekly cron (see migration 20260917170000): Monday 8am UTC. Two jobs in one
// pass over active clients:
//
// 1. Persist real leads_generated + email_opens, plus website_visits read from
//    the client's Google Analytics (when connected; left untouched otherwise),
//    into the client_analytics row for the trailing 7 days -- this runs
//    for every active client regardless of the email toggle, because the
//    Home tab's stat cards read this table directly and shouldn't go stale
//    just because someone opted out of the email.
// 2. Email the recap, skipped only when every portal user on the account
//    has turned client_portal_preferences.weekly_recap_email off (no
//    preference row at all defaults to opted-in).
//
// A request naming a single `client_id` is an admin manually resending one
// client's recap.

interface ClientRow {
  id: string;
  business_name: string;
  email: string;
}

function formatVisits(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

Deno.serve(async (req) => {
  const opts = handleOptions(req);
  if (opts) return opts;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const results: Record<string, string> = {};

  try {
    const { client_id: onlyClientId, password } = await req.json().catch(() => ({}));

    if (onlyClientId) {
      const auth = await checkAdminAuth(req, supabase, password);
      if (!auth.authorized) {
        return errorResponse("Unauthorized", 401);
      }
    } else {
      // The all-clients run emails every active client: cron, service or admin only.
      const denied = await requirePipelineAuth(req, supabase);
      if (denied) return denied;
    }

    const clientQuery = supabase
      .from("client_accounts")
      .select("id, business_name, email")
      .eq("status", "active")
      .not("email", "is", null);
    const { data: clients, error: clientsError } = onlyClientId
      ? await clientQuery.eq("id", onlyClientId)
      : await clientQuery;
    if (clientsError) throw clientsError;

    if (onlyClientId && (clients ?? []).length === 0) {
      return errorResponse("Client not found, inactive, or has no email set", 404);
    }

    const portalUrl = "https://client.orangedoormarketing.com";

    // Trailing 7 days: yesterday back 6 days.
    const periodEnd = new Date();
    periodEnd.setUTCDate(periodEnd.getUTCDate() - 1);
    const periodStart = new Date(periodEnd);
    periodStart.setUTCDate(periodStart.getUTCDate() - 6);
    const periodStartStr = isoDate(periodStart);
    const periodEndStr = isoDate(periodEnd);
    const periodStartIso = periodStart.toISOString();
    const periodEndIsoExclusive = new Date(periodEnd.getTime() + 24 * 60 * 60 * 1000).toISOString();

    for (const client of (clients ?? []) as ClientRow[]) {
      try {
        // Counts come from one SQL function shared with the admin panel and
        // the portal tab: contactable, visible pipeline leads only, and opens
        // that aren't security scanners (outreach_period_metrics).
        const [metricsRes, existingRes] = await Promise.all([
          supabase.rpc("outreach_period_metrics", {
            p_client_id: client.id,
            p_start: periodStartIso,
            p_end_exclusive: periodEndIsoExclusive,
          }),
          supabase.from("client_analytics").select("id, metrics")
            .eq("client_account_id", client.id).eq("period_start", periodStartStr).eq("period_end", periodEndStr)
            .maybeSingle(),
        ]);
        if (metricsRes.error) throw metricsRes.error;

        const leadsGenerated = Number(metricsRes.data?.leads_generated ?? 0);
        const emailOpens = Number(metricsRes.data?.email_opens ?? 0);
        const existingMetrics: Record<string, number> = (existingRes.data?.metrics as Record<string, number> | undefined) ?? {};
        const mergedMetrics: Record<string, number> = { ...existingMetrics, leads_generated: leadsGenerated, email_opens: emailOpens };
        // Website visits come from Google Analytics. No connection (or Google down) = unknown,
        // so the email and card show nothing rather than a made-up zero.
        const ga = await fetchGaWindow(supabase, client.id, periodStartStr, periodEndStr);
        if (ga) mergedMetrics.website_visits = ga.visits;

        if (existingRes.data) {
          await supabase.from("client_analytics").update({ metrics: mergedMetrics }).eq("id", existingRes.data.id);
        } else {
          await supabase.from("client_analytics").insert({
            client_account_id: client.id,
            period_start: periodStartStr,
            period_end: periodEndStr,
            metrics: mergedMetrics,
          });
        }

        const websiteVisits = mergedMetrics.website_visits as number | undefined;

        // Respect the toggle for the email itself only -- the metrics above
        // are persisted either way. No preference row at all means nobody's
        // touched it, which defaults to opted-in.
        const { data: prefRows } = await supabase
          .from("client_portal_preferences")
          .select("weekly_recap_email")
          .eq("client_account_id", client.id);
        const optedIn = !prefRows || prefRows.length === 0 || prefRows.some((p: { weekly_recap_email: boolean }) => p.weekly_recap_email !== false);
        if (!optedIn) {
          results[client.id] = `metrics saved, email skipped: opted out (leads=${leadsGenerated}, opens=${emailOpens})`;
          continue;
        }

        const statCards = [
          websiteVisits != null
            ? `<div style="flex:1;background:#f4f4f5;border-radius:8px;padding:16px;"><p style="margin:0;font-size:12px;color:#666;">Website Traffic</p><p style="margin:4px 0 0;font-size:24px;font-weight:bold;color:#1a1a1a;">${formatVisits(websiteVisits)}</p></div>`
            : "",
          `<div style="flex:1;background:#f4f4f5;border-radius:8px;padding:16px;"><p style="margin:0;font-size:12px;color:#666;">New Leads</p><p style="margin:4px 0 0;font-size:24px;font-weight:bold;color:#1a1a1a;">${leadsGenerated}</p></div>`,
        ].filter(Boolean).join("");

        const subject = `${client.business_name}'s weekly recap`;
        const html = `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h1 style="color: #1a1a1a;">Your weekly recap</h1>
            <p>Here's how ${client.business_name} did this past week (${periodStartStr} to ${periodEndStr}).</p>
            <div style="display:flex;gap:12px;margin:20px 0;">${statCards}</div>
            <a href="${portalUrl}" style="display: inline-block; background: #f97316; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px;">View Full Dashboard</a>
            <p style="color: #888; margin-top: 30px; font-size: 12px;">You're getting this because weekly recap emails are on for your portal account. Manage this anytime in Settings.</p>
          </div>
        `;

        await resend.emails.send({
          from: "Orange Door Marketing <hello@orangedoormarketing.com>",
          to: [client.email],
          subject,
          html,
        });

        await supabase.from("email_logs").insert({
          recipient_email: client.email,
          subject,
          status: "sent",
          metadata: {
            type: "weekly_recap",
            client_account_id: client.id,
            website_visits: websiteVisits ?? null,
            leads_generated: leadsGenerated,
            email_opens: emailOpens,
          },
        });

        // Client-visible confirmation that the recap actually went out --
        // shows up in the Home tab's Recent Activity feed.
        await logActivity(supabase, client.id, {
          type: "weekly_recap_sent",
          title: "Weekly recap emailed",
          description: `${leadsGenerated} new lead${leadsGenerated === 1 ? "" : "s"}${websiteVisits != null ? `, ${formatVisits(websiteVisits)} website visits` : ""} this week`,
          icon: "send",
          metadata: { website_visits: websiteVisits ?? null, leads_generated: leadsGenerated, email_opens: emailOpens },
        });

        results[client.id] = `sent: traffic=${websiteVisits ?? "n/a"}, leads=${leadsGenerated}, opens=${emailOpens}`;
      } catch (e) {
        results[client.id] = `error: ${e instanceof Error ? e.message : String(e)}`;
      }
    }

    return jsonResponse({ results });
  } catch (e) {
    console.error("send-weekly-recap failed:", e);
    return errorResponse(e);
  }
});
