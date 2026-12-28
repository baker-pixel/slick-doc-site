import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handleOptions, jsonResponse, errorResponse } from "../_shared/core/http.ts";
import { checkClientOrAdminAuth } from "../_shared/core/auth.ts";
import { GSC_SCOPES, redirectUri, safeReturnOrigin, signState } from "../_shared/google/oauth.ts";
import { getAccessToken, google, NeedsReconnect, revokeIfUnshared } from "../_shared/google/analyticsData.ts";
import { searchWindows, toMetrics } from "../_shared/google/searchConsole.ts";

// Portal-facing API for the client's Search Console connection:
//   status | start | sites | select_site | report | disconnect
// Tokens never leave this function.

const TABLE = "google_search_console_connections";
const API = "https://www.googleapis.com/webmasters/v3/sites";

const listSites = async (token: string): Promise<string[]> => {
  const j = await google(token, API);
  return (j.siteEntry ?? []).filter((s: any) => s.permissionLevel !== "siteUnverifiedUser").map((s: any) => s.siteUrl as string);
};

Deno.serve(async (req) => {
  const opts = handleOptions(req);
  if (opts) return opts;

  try {
    const { action, client_account_id, ...args } = await req.json().catch(() => ({}));
    if (!client_account_id || !action) return errorResponse("action and client_account_id are required", 400);

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const auth = await checkClientOrAdminAuth(req, supabase, client_account_id);
    if (!auth.authorized) return errorResponse("Unauthorized", 401);

    const { data: conn, error: connError } = await supabase.from(TABLE).select("*").eq("client_id", client_account_id).maybeSingle();
    if (connError) throw connError;

    if (action === "status") {
      return jsonResponse({
        connected: !!conn,
        needs_reconnect: conn?.status === "needs_reconnect",
        email: conn?.google_email ?? null,
      });
    }

    if (action === "start") {
      const state = await signState({ c: client_account_id, u: auth.userId, o: safeReturnOrigin(args.return_origin), p: "gsc" });
      const q = new URLSearchParams({
        client_id: Deno.env.get("GOOGLE_CLIENT_ID")!, redirect_uri: redirectUri(), response_type: "code",
        scope: GSC_SCOPES.join(" "), access_type: "offline", prompt: "consent select_account", state,
      });
      return jsonResponse({ url: `https://accounts.google.com/o/oauth2/v2/auth?${q}` });
    }

    if (action === "disconnect") {
      if (conn) {
        await revokeIfUnshared(supabase, conn, TABLE);
        const { error } = await supabase.from(TABLE).delete().eq("id", conn.id);
        if (error) throw error;
      }
      return jsonResponse({ ok: true });
    }

    // Everything below needs a live connection.
    if (!conn) return jsonResponse({ state: "not_connected" });
    if (conn.status === "needs_reconnect") return jsonResponse({ state: "needs_reconnect" });

    try {
      const token = await getAccessToken(supabase, conn, TABLE);

      if (action === "sites") return jsonResponse({ sites: await listSites(token) });

      if (action === "select_site") {
        const site = String(args.site_url ?? "");
        // Only accept a site this Google account can actually see.
        if (!(await listSites(token)).includes(site)) return errorResponse("That site isn't available to this Google account.", 400);
        const { error } = await supabase.from(TABLE).update({ site_url: site, updated_at: new Date().toISOString() }).eq("id", conn.id);
        if (error) throw error;
        return jsonResponse({ ok: true });
      }

      if (action === "report") {
        if (!conn.site_url) return jsonResponse({ state: "no_site" });
        const days = [7, 28, 90].includes(Number(args.days)) ? Number(args.days) : 28;
        const { current, previous } = searchWindows(days);
        const query = async (range: typeof current, extra: Record<string, unknown> = {}) =>
          (await google(token, `${API}/${encodeURIComponent(conn.site_url)}/searchAnalytics/query`, { ...range, ...extra })).rows ?? [];
        // With no dimensions Google returns one totals row (none if there was no traffic).
        const [cur, prev, daily, queries, pages] = await Promise.all([
          query(current),
          query(previous),
          query(current, { dimensions: ["date"] }),
          query(current, { dimensions: ["query"], rowLimit: 10 }),
          query(current, { dimensions: ["page"], rowLimit: 10 }),
        ]);
        const named = (r: any) => ({ name: r.keys[0] as string, ...toMetrics(r) });
        return jsonResponse({
          state: "active",
          site: conn.site_url,
          email: conn.google_email,
          range: current,
          current: toMetrics(cur[0]),
          previous: toMetrics(prev[0]),
          daily: daily.map((r: any) => ({ day: r.keys[0] as string, ...toMetrics(r) })),
          top_queries: queries.map(named),
          top_pages: pages.map(named),
        });
      }
    } catch (e) {
      if (e instanceof NeedsReconnect) return jsonResponse({ state: "needs_reconnect" });
      throw e;
    }

    return errorResponse("Unknown action", 400);
  } catch (e) {
    console.error("google-search-console failed:", e);
    return errorResponse(e);
  }
});
