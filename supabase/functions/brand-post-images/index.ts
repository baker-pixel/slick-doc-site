import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkPipelineAuth } from "../_shared/core/auth.ts";
import { IMAGE_STYLES } from "../_shared/social/creativeImagePrompt.ts";
import { IMAGE_ELIGIBLE_PLATFORMS, imageSizeForPlatform } from "../_shared/social/socialImagePrompt.ts";
import { buildBrandDna, promptColours, type BrandRow } from "../_shared/social/brandDna.ts";
import { parseSize, renderBrandedPost, writeOverlayCopy } from "../_shared/social/brandPost.ts";

// Puts each client's real brand on their post images: headline and button in the font from their
// website, their colours and logo, composited over the generated photo (see api/render-branded-post.ts).
// The photo is kept as metadata.image_raw_url; metadata.image_url becomes the branded picture, so the
// client's approval view, the admin panel and the publisher all show and send the branded one.
// Idempotent: a post is done once metadata.image_branded_url equals metadata.image_url, and it is
// redone if a regenerated photo replaces image_url.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Each post costs one small model call plus one Chromium render (a few seconds).
const MAX_PER_RUN = 4;
const MAX_ATTEMPTS = 3;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    const body = await req.json().catch(() => ({}));
    if (!(await checkPipelineAuth(req, supabase, body.password))) return json({ error: "Unauthorized" }, 401);

    const clientId: string | undefined = body.client_id;
    const dryRun = !!body.dry_run; // writes the copy and renders, but saves nothing; returns the picture URL-less summary

    let q = supabase
      .from("content_calendar")
      .select("id, client_account_id, platform, title, content, status, metadata, scheduled_for")
      .in("platform", IMAGE_ELIGIBLE_PLATFORMS)
      .in("status", ["draft", "scheduled", "approved"])
      .not("metadata->>image_url", "is", null)
      .order("scheduled_for", { ascending: true })
      .limit(300);
    if (clientId) q = q.eq("client_account_id", clientId);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    // Keep context_profile.brand_colors (colour NAMES the photo prompt reads) in step with the confirmed
    // brand colours, so photos are shot in the brand's palette before this step ever runs on them.
    const synced = await syncPhotoColours(supabase, clientId);

    const todo = (rows ?? []).filter((r: any) => {
      const m = r.metadata ?? {};
      if (m.image_branded_url && m.image_branded_url === m.image_url) return false;
      if ((Number(m.image_brand_attempts) || 0) >= MAX_ATTEMPTS && !body.force) return false;
      // An image that already draws its own title (report page, chart graphic) would get two headlines.
      const own = IMAGE_STYLES.find((s) => s.id === m.image_style_id);
      if (own?.text === "title") return false;
      return !!r.content && !r.content.includes("generating");
    });

    const clientIds = [...new Set(todo.map((r: any) => r.client_account_id).filter(Boolean))] as string[];
    const results: Record<string, unknown>[] = [];
    if (!clientIds.length) return json({ processed: 0, results, colours_synced: synced });

    const [{ data: clients }, { data: assets }] = await Promise.all([
      supabase.from("client_accounts").select("id, business_name, industry, context_profile").in("id", clientIds),
      supabase.from("brand_assets").select("client_account_id, asset_type, name, file_path, file_url, is_primary, confirmed, metadata").in("client_account_id", clientIds),
    ]);
    const clientById = new Map((clients ?? []).map((c: any) => [c.id, c]));
    const assetsBy = new Map<string, BrandRow[]>();
    for (const a of assets ?? []) {
      const list = assetsBy.get((a as any).client_account_id) ?? [];
      list.push(a as BrandRow);
      assetsBy.set((a as any).client_account_id, list);
    }

    let done = 0;
    for (const post of todo as any[]) {
      if (done >= MAX_PER_RUN) break;
      const client: any = clientById.get(post.client_account_id);
      if (!client) continue;
      const profile = client.context_profile ?? {};
      if (profile.image_branding === false) continue; // the client opted out of the branded layer
      const dna = buildBrandDna(assetsBy.get(post.client_account_id) ?? []);
      if (!dna.ready) { results.push({ post: post.id, client: client.business_name, skipped: "no confirmed brand colours" }); continue; }

      done++;
      const meta = post.metadata ?? {};
      const rawUrl: string = meta.image_raw_url && meta.image_branded_url === meta.image_url ? meta.image_raw_url : meta.image_url;
      try {
        const neverSay: string[] = Array.isArray(profile.never_say) ? profile.never_say.filter((x: unknown) => typeof x === "string") : [];
        const copy = await writeOverlayCopy({ post, client, dna, neverSay });
        if (!copy) throw new Error("no usable headline");

        let logoUrl: string | null = null;
        if (dna.logoPath) {
          const { data: signed } = await supabase.storage.from("brand-assets").createSignedUrl(dna.logoPath, 600);
          logoUrl = signed?.signedUrl ?? null;
        }
        const { width, height } = parseSize(imageSizeForPlatform(post.platform));
        const out = await renderBrandedPost({ photoUrl: rawUrl, logoUrl, width, height, businessName: client.business_name, dna, copy });

        const summary = { post: post.id, client: client.business_name, headline: copy.headline, cta: copy.cta, font: dna.font, font_loaded: out.fontLoaded, logo_used: out.logoUsed };
        if (dryRun) { results.push({ ...summary, dry_run: true, bytes: out.base64.length }); continue; }

        const bytes = Uint8Array.from(atob(out.base64), (c) => c.charCodeAt(0));
        const path = `social/branded/${post.id}_${Date.now()}.jpg`;
        const { error: upErr } = await supabase.storage.from("generated-images").upload(path, bytes, { contentType: "image/jpeg", upsert: true });
        if (upErr) throw new Error(`upload failed: ${upErr.message}`);
        const brandedUrl = supabase.storage.from("generated-images").getPublicUrl(path).data.publicUrl;

        // Re-read right before writing so a concurrent change to this post's metadata is not lost, and
        // skip the write if a new photo arrived while we were rendering this one.
        const { data: fresh } = await supabase.from("content_calendar").select("metadata").eq("id", post.id).single();
        const fm = fresh?.metadata ?? {};
        if (fm.image_url !== meta.image_url) { results.push({ ...summary, skipped: "photo changed while rendering" }); continue; }
        const { error: wErr } = await supabase.from("content_calendar").update({
          metadata: {
            ...fm,
            image_raw_url: rawUrl,
            image_url: brandedUrl,
            image_branded_url: brandedUrl,
            image_overlay: { headline: copy.headline, cta: copy.cta, font: dna.font, font_loaded: out.fontLoaded, logo_used: out.logoUsed, branded_at: new Date().toISOString() },
            image_brand_attempts: 0,
          },
        }).eq("id", post.id);
        if (wErr) throw new Error(wErr.message);
        results.push({ ...summary, saved: true, image_url: brandedUrl });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`[brand-post-images] ${post.id}: ${msg}`);
        if (!dryRun) {
          const { data: fresh } = await supabase.from("content_calendar").select("metadata").eq("id", post.id).single();
          await supabase.from("content_calendar").update({
            metadata: { ...(fresh?.metadata ?? meta), image_brand_attempts: (Number(meta.image_brand_attempts) || 0) + 1, image_brand_error: msg.slice(0, 300) },
          }).eq("id", post.id);
        }
        results.push({ post: post.id, client: client.business_name, error: msg });
      }
    }
    return json({ processed: results.length, results, colours_synced: synced });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("brand-post-images error:", msg);
    return json({ error: msg }, 500);
  }
});

async function syncPhotoColours(supabase: any, clientId?: string): Promise<number> {
  try {
    let q = supabase.from("brand_assets").select("client_account_id, asset_type, name, is_primary, confirmed, metadata, file_path, file_url").eq("asset_type", "color").eq("confirmed", true);
    if (clientId) q = q.eq("client_account_id", clientId);
    const { data: colourRows } = await q;
    const by = new Map<string, BrandRow[]>();
    for (const r of colourRows ?? []) {
      const l = by.get(r.client_account_id) ?? [];
      l.push(r);
      by.set(r.client_account_id, l);
    }
    if (!by.size) return 0;
    const { data: clients } = await supabase.from("client_accounts").select("id, context_profile").in("id", [...by.keys()]);
    let n = 0;
    for (const c of clients ?? []) {
      const names = promptColours(buildBrandDna(by.get(c.id)!));
      const have: string[] = Array.isArray(c.context_profile?.brand_colors) ? c.context_profile.brand_colors : [];
      if (!names.length || JSON.stringify(have) === JSON.stringify(names)) continue;
      await supabase.rpc("patch_context_profile", { p_client: c.id, p_patch: { brand_colors: names } });
      n++;
    }
    return n;
  } catch (e) {
    console.warn("[brand-post-images] colour sync failed:", e instanceof Error ? e.message : e);
    return 0;
  }
}
