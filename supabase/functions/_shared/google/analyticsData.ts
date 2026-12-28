import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tokenRequest } from "./oauth.ts";
import { decryptToken, encryptToken } from "./tokenCrypto.ts";

// Google Analytics is the one source of truth for website traffic. The portal's
// google-analytics-connect function, the weekly recap and the cycle review all read
// it through here. Tokens stay server-side.

export class NeedsReconnect extends Error {}

export type ConnectionTable = "google_analytics_connections" | "google_search_console_connections";

/**
 * Revoking a token drops the whole grant for that Google account: both products, and every
 * client that account connected. So only revoke when no other connection relies on it.
 */
export async function revokeIfUnshared(supabase: SupabaseClient, conn: any, table: ConnectionTable): Promise<void> {
  if (!conn.google_email) return;
  for (const t of ["google_analytics_connections", "google_search_console_connections"] as const) {
    let q = supabase.from(t).select("id", { count: "exact", head: true }).eq("google_email", conn.google_email);
    if (t === table) q = q.neq("id", conn.id);
    const { count, error } = await q;
    if (error || count) return;
  }
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(await decryptToken(conn.refresh_token_enc))}`, { method: "POST" });
  } catch (e) {
    console.error("google revoke failed (continuing):", e);
  }
}

export async function getAccessToken(
  supabase: SupabaseClient,
  conn: any,
  table: ConnectionTable = "google_analytics_connections",
): Promise<string> {
  if (conn.access_token_enc && conn.expires_at && new Date(conn.expires_at).getTime() - Date.now() > 60_000) {
    return await decryptToken(conn.access_token_enc);
  }
  const refresh = await decryptToken(conn.refresh_token_enc);
  const r = await tokenRequest({ grant_type: "refresh_token", refresh_token: refresh });
  if (!r.ok) {
    // invalid_grant = revoked/expired (Testing-mode tokens last 7 days) -> ask the client to reconnect.
    if (r.body?.error === "invalid_grant") {
      await supabase.from(table).update({ status: "needs_reconnect", updated_at: new Date().toISOString() }).eq("id", conn.id);
      throw new NeedsReconnect();
    }
    throw new Error(`Google token refresh failed (${r.status})`);
  }
  await supabase.from(table).update({
    access_token_enc: await encryptToken(r.body.access_token),
    expires_at: new Date(Date.now() + (Number(r.body.expires_in) || 3600) * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("id", conn.id);
  return r.body.access_token;
}

export async function google(token: string, url: string, body?: unknown) {
  const r = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error("google api error:", url, r.status, JSON.stringify(j?.error ?? j).slice(0, 300));
    throw new Error(r.status === 403 ? "Google denied access to this property. Check the account's permissions." : `Google API error (${r.status})`);
  }
  return j;
}

export interface GaWindow {
  /** Distinct visitors (Google "active users") in the window. */
  visits: number;
  pageviews: number;
  /** Days Google returned a row for; a window can be partly empty. */
  days_with_data: number;
  window_days: number;
  /** Where visits came from (Google "session source"), most sessions first. */
  top_referrers: { host: string; views: number }[];
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: any) => Number(v?.value ?? 0);

/**
 * Traffic for [startDate, endDate] inclusive (YYYY-MM-DD), or null when the client has no
 * usable Google connection (not connected, no property chosen, needs reconnect) or Google
 * is unavailable. Never throws: callers treat null as "unknown", not as zero.
 */
export async function fetchGaWindow(
  supabase: SupabaseClient,
  clientId: string,
  startDate: string,
  endDate: string,
): Promise<GaWindow | null> {
  if (!ISO_DAY.test(startDate) || !ISO_DAY.test(endDate) || startDate > endDate) return null;
  try {
    const { data: conn } = await supabase.from("google_analytics_connections").select("*").eq("client_id", clientId).maybeSingle();
    if (!conn || conn.status === "needs_reconnect" || !conn.property_id) return null;
    const token = await getAccessToken(supabase, conn);
    const range = { startDate, endDate };
    const j = await google(token, `https://analyticsdata.googleapis.com/v1beta/${conn.property_id}:batchRunReports`, {
      requests: [
        { dateRanges: [range], metrics: [{ name: "activeUsers" }, { name: "screenPageViews" }] },
        { dateRanges: [range], dimensions: [{ name: "date" }], metrics: [{ name: "sessions" }] },
        {
          dateRanges: [range],
          dimensions: [{ name: "sessionSource" }],
          metrics: [{ name: "sessions" }],
          orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
          limit: 5,
        },
      ],
    });
    const [totals, daily, sources] = j.reports ?? [];
    const m = totals?.rows?.[0]?.metricValues ?? [];
    const days = Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000) + 1;
    return {
      visits: num(m[0]),
      pageviews: num(m[1]),
      days_with_data: (daily?.rows ?? []).filter((r: any) => num(r.metricValues?.[0]) > 0).length,
      window_days: days,
      top_referrers: (sources?.rows ?? []).map((r: any) => ({ host: r.dimensionValues?.[0]?.value ?? "(unknown)", views: num(r.metricValues?.[0]) })),
    };
  } catch (e) {
    if (!(e instanceof NeedsReconnect)) console.error("fetchGaWindow failed:", e);
    return null;
  }
}
