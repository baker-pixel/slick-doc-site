// deno-lint-ignore-file no-explicit-any
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/core/http.ts";
import { serviceClient } from "../_shared/core/supabase.ts";
import { checkAdminAuth } from "../_shared/core/auth.ts";
import { buildKnowledgeMap, type TopicIn } from "../_shared/client/knowledgeGraph.ts";

// Admin-only. The client's knowledge map (docs/client-knowledge.md, step 4): services, the website pages that cover
// them and the topics posted about them, computed on read from existing tables. Nothing is stored.
//   { client_id } -> { map, site: { pages, crawled_at }, generated_at }
serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const supabase = serviceClient();
  try {
    const body = await req.json().catch(() => ({}));
    const auth = await checkAdminAuth(req, supabase, typeof body.password === "string" ? body.password : null);
    if (!auth.authorized) return jsonResponse({ error: "Unauthorized" }, 401);
    const clientId: string | undefined = body.client_id;
    if (!clientId) return jsonResponse({ error: "client_id is required" }, 400);

    const { data: client } = await supabase.from("client_accounts").select("id, context_profile").eq("id", clientId).maybeSingle();
    if (!client) return jsonResponse({ error: "Client not found" }, 404);

    const { data: crawl } = await supabase.from("site_crawls").select("id, created_at")
      .eq("client_account_id", clientId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const { data: pageRows, error: pErr } = crawl
      ? await supabase.from("site_pages").select("url, title, page_type, content_text").eq("crawl_id", crawl.id).eq("status", "done").limit(400)
      : { data: [], error: null };
    if (pErr) throw pErr;

    const { data: cal, error: cErr } = await supabase.from("content_calendar")
      .select("status, scheduled_for, published_at, metadata").eq("client_account_id", clientId).limit(2000);
    if (cErr) throw cErr;
    const byTopic = new Map<string, TopicIn>();
    for (const r of cal ?? []) {
      const t = typeof r.metadata?.topic === "string" ? r.metadata.topic.trim() : "";
      if (!t) continue;
      const e = byTopic.get(t) ?? { topic: t, published: 0, scheduled: 0, last_at: null };
      if (r.status === "published") {
        e.published++;
        const d = r.published_at ?? r.scheduled_for;
        if (d && (!e.last_at || d > e.last_at)) e.last_at = d;
      } else if (r.status === "scheduled") e.scheduled++;
      byTopic.set(t, e);
    }

    const services = Array.isArray(client.context_profile?.services) ? client.context_profile.services : [];
    const map = buildKnowledgeMap({
      services,
      pages: (pageRows ?? []).map((p: any) => ({ url: p.url, title: p.title, page_type: p.page_type, text: p.content_text })),
      topics: [...byTopic.values()],
    });
    // The edge list can be long; the screen needs the per-service view, so cap what is sent.
    return jsonResponse({ map: { ...map, edges: map.edges.slice(0, 300) }, site: { pages: map.counts.pages, crawled_at: crawl?.created_at ?? null }, generated_at: new Date().toISOString() });
  } catch (e) {
    console.error("client-knowledge-map error:", e instanceof Error ? e.message : e);
    return errorResponse(e);
  }
});
