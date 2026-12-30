import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/core/http.ts";
import { serviceClient } from "../_shared/core/supabase.ts";
import { checkPipelineAuth } from "../_shared/core/auth.ts";
import { MAX_BACKFILL_AGE_MS, needsRefresh, normalizeMetrics, pickFeedPost, pickResult } from "../_shared/social/analyst/pfmMetrics.ts";

// Pulls performance numbers for published posts from Post for Me and stores
// them in post_metrics, where the Social steward (and anything else) reads them.
// Meant for a schedule; also callable by an admin. Each run handles a bounded
// batch, most-in-need first, so repeated runs catch up.
//   body: { client_id?: uuid, dryRun?: boolean }   dryRun writes nothing and returns the raw metrics of the first post, to check the shape.

const PFM_API = "https://api.postforme.dev";
const BATCH = 20;
const PACE_MS = 1000; // Post for Me answered 429 after ~7 back-to-back calls
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== "POST") return errorResponse("use POST", 405);

  const supabase = serviceClient();
  let body: { password?: string; client_id?: string; dryRun?: boolean } = {};
  try { body = await req.json(); } catch { /* empty body */ }
  if (!(await checkPipelineAuth(req, supabase, body.password))) return errorResponse("Unauthorized", 401);
  if (body.client_id && !UUID.test(body.client_id)) return errorResponse("client_id must be a UUID", 400);

  const key = Deno.env.get("POSTFORME_API_KEY");
  if (!key) return errorResponse("POSTFORME_API_KEY not configured", 500);

  try {
    const now = Date.now();
    let q = supabase.from("content_calendar")
      .select("id, client_account_id, platform, postforme_post_id, published_at, metadata")
      .eq("status", "published").not("postforme_post_id", "is", null)
      .gte("published_at", new Date(now - MAX_BACKFILL_AGE_MS).toISOString())
      .order("published_at", { ascending: false }).limit(400);
    if (body.client_id) q = q.eq("client_account_id", body.client_id);
    const { data: rows, error } = await q;
    if (error) throw error;

    const { data: have } = await supabase.from("post_metrics")
      .select("calendar_id, fetched_at, pfm_account_id, platform_post_id")
      .in("calendar_id", (rows ?? []).map((r) => r.id));
    const existing = new Map((have ?? []).map((h) => [h.calendar_id, h]));

    // Posts with no reading first, then the stalest.
    const due = (rows ?? [])
      .filter((r) => r.client_account_id && needsRefresh(r.published_at, existing.get(r.id)?.fetched_at, now))
      .sort((a, b) => (existing.get(a.id)?.fetched_at ?? "").localeCompare(existing.get(b.id)?.fetched_at ?? ""))
      .slice(0, BATCH);

    const summary = { due: due.length, updated: 0, not_found: 0, no_result: 0, no_platform_id: 0, errors: 0, stopped: null as string | null };
    const noResultDetail: Record<string, unknown>[] = [];
    const samples: Record<string, unknown>[] = [];
    const get = async (path: string) => {
      await new Promise((r) => setTimeout(r, PACE_MS));
      return await fetch(`${PFM_API}${path}`, { headers: { Authorization: `Bearer ${key}` } });
    };

    // A post Post for Me cannot tell us about (e.g. its account was since replaced) is recorded with
    // empty numbers, so the usual refresh cadence applies and it is not asked about on every run.
    const recordEmpty = async (row: any, why: Record<string, unknown>) => {
      if (body.dryRun) return;
      await supabase.from("post_metrics").upsert({
        calendar_id: row.id, client_account_id: row.client_account_id, platform: row.platform, posted_at: row.published_at,
        raw: { no_result: true, ...why }, fetched_at: new Date().toISOString(),
      }, { onConflict: "calendar_id" });
    };

    for (const row of due) {
      try {
        const prior = existing.get(row.id);
        let account = prior?.pfm_account_id ?? null;
        let platformPostId: string | null = prior?.platform_post_id ?? (row.metadata as any)?.platform_post_id ?? null;

        if (!account) {
          const r = await get(`/v1/social-post-results?post_id=${encodeURIComponent(row.postforme_post_id)}&limit=10`);
          if (r.status === 429) { summary.stopped = "rate limited"; break; }
          if (r.status === 401 || r.status === 403) { summary.stopped = `Post for Me refused the key (${r.status})`; break; }
          if (!r.ok) { summary.errors++; continue; }
          const payload = await r.json();
          const list = Array.isArray(payload) ? payload : payload?.data ?? [];
          const picked = pickResult(list, platformPostId);
          if (!picked) {
            summary.no_result++;
            const why = { results_returned: list.length, successful: list.filter((x: any) => x?.success).length };
            if (noResultDetail.length < 3) noResultDetail.push({ platform: row.platform, posted: String(row.published_at).slice(0, 10), ...why });
            await recordEmpty(row, why);
            continue;
          }
          account = picked.social_account_id ?? null;
          platformPostId ??= picked.platform_data?.id ?? null;
        }
        if (!account) { summary.no_result++; await recordEmpty(row, { no_account: true }); continue; }
        if (!platformPostId) { summary.no_platform_id++; continue; }

        const f = await get(`/v1/social-account-feeds/${encodeURIComponent(account)}?expand=metrics&platform_post_id=${encodeURIComponent(platformPostId)}&limit=5`);
        if (f.status === 429) { summary.stopped = "rate limited"; break; }
        if (f.status === 401 || f.status === 403) { summary.stopped = `Post for Me refused the key (${f.status})`; break; }
        if (!f.ok) { summary.errors++; continue; }
        const feed = await f.json();
        const item = pickFeedPost(Array.isArray(feed) ? feed : feed?.data ?? [], platformPostId);

        // Not in the feed (deleted, or too old for the platform): record that, so it is not asked again every run.
        const m = item ? normalizeMetrics(row.platform, item.metrics) : normalizeMetrics(row.platform, null);
        if (!item) summary.not_found++; else summary.updated++;
        if (samples.length < 3) samples.push({ platform: row.platform, found: !!item, normalized: m, raw_keys: item?.metrics ? Object.keys(item.metrics as object) : [], ...(body.dryRun && samples.length === 0 ? { raw: item?.metrics ?? null } : {}) });

        if (!body.dryRun) {
          const { error: upErr } = await supabase.from("post_metrics").upsert({
            calendar_id: row.id, client_account_id: row.client_account_id, platform: row.platform,
            pfm_account_id: account, platform_post_id: platformPostId, posted_at: row.published_at,
            ...m, raw: item ? item.metrics : { not_found: true }, fetched_at: new Date().toISOString(),
          }, { onConflict: "calendar_id" });
          if (upErr) throw upErr;
        }
      } catch (e) {
        console.error(`sync-post-metrics: ${row.id}`, e instanceof Error ? e.message : e);
        summary.errors++;
      }
    }

    console.log("sync-post-metrics:", JSON.stringify(summary));
    return jsonResponse({ success: true, dryRun: !!body.dryRun, ...summary, no_result_detail: noResultDetail, samples });
  } catch (e) {
    console.error("[sync-post-metrics]", e);
    return errorResponse(e, 500);
  }
});
