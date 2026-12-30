import { callAIJson, MODELS } from "../../ai/ai.ts";
import { playbook } from "../../playbooks/index.ts";
import type { ImageReference } from "../../ai/gptImage.ts";
import type { BrandDesign } from "./brandDesign.ts";
import { AI_TELLS, CLICHES, REALISM, type CreativeImagePrefs, type CreativeImageResult, type RecentImage, overusedMotifs } from "./creativeImagePrompt.ts";

// A finished Facebook/Instagram feed ad, briefed the way a paid-social team briefs it: format, product,
// brand, angle, the exact headline, a specific scene, what the product screen shows, the palette, the mood.
// Opt-in per client: context_profile.image_branding = true AND ad_template = true.
// Optional per client: ui_brief (a plain description of the app screen, used when no real screens are
// uploaded) and ad_cta (a short call-to-action line drawn as part of the ad; off by default).

export interface AdRef extends ImageReference { kind: "logo" | "product" }

export function adModeOn(prefs: CreativeImagePrefs | undefined): boolean {
  const p = prefs as (CreativeImagePrefs & { ad_template?: boolean }) | undefined;
  return !!p?.brand_design && p.image_branding === true && p.ad_template === true;
}

const MAX_REF_BYTES = 4_000_000;

/** The brand's logo and real product screens, downloaded for the image model to use as visual sources. */
export async function loadAdReferences(supabase: any, clientId: string): Promise<AdRef[]> {
  const { data: rows } = await supabase
    .from("brand_assets")
    .select("asset_type, name, file_path, is_primary, confirmed")
    .eq("client_account_id", clientId)
    .in("asset_type", ["logo", "app_screen", "product_image"])
    .not("file_path", "is", null);
  // A scanned logo counts once confirmed; a screen someone uploaded on purpose needs no extra confirmation.
  // Only files under this client's own folder: a row pointing at another client's path must never be downloaded.
  const usable = (rows ?? []).filter((r: any) =>
    String(r.file_path).startsWith(`${clientId}/`) && !String(r.file_path).includes("..") && (r.asset_type !== "logo" || r.confirmed === true));
  const sorted = [...usable].sort((a: any, b: any) => Number(!!b.is_primary) - Number(!!a.is_primary));
  const picks = [
    ...sorted.filter((r: any) => r.asset_type === "logo").slice(0, 1),
    ...sorted.filter((r: any) => r.asset_type !== "logo").slice(0, 3),
  ];
  const out: AdRef[] = [];
  for (const r of picks) {
    try {
      // Storage often reports application/octet-stream, so trust the file extension, not blob.type.
      const ext = String(r.file_path).split(".").pop()?.toLowerCase() ?? "";
      const type = ext === "png" ? "image/png" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : null;
      if (!type) { console.warn(`[ad] reference skipped (unsupported type .${ext}): ${r.file_path}`); continue; }
      const { data: blob } = await supabase.storage.from("brand-assets").download(r.file_path);
      if (!blob) { console.warn(`[ad] reference skipped (download returned nothing): ${r.file_path}`); continue; }
      if (blob.size > MAX_REF_BYTES) { console.warn(`[ad] reference skipped (${blob.size} bytes is over the ${MAX_REF_BYTES} cap): ${r.file_path}`); continue; }
      out.push({ kind: r.asset_type === "logo" ? "logo" : "product", bytes: new Uint8Array(await blob.arrayBuffer()), type, name: `${r.asset_type}-${out.length + 1}.${ext === "jpeg" ? "jpg" : ext}` });
    } catch (e) {
      console.warn("[ad] reference skipped:", e instanceof Error ? e.message : e);
    }
  }
  return out;
}

interface AdIdea { angle: string; scene: string }

/**
 * The scene describes the picture, never the words in it: the exact headline is supplied separately.
 * Drop any sentence that talks about text or that carries a quoted line, so the image model cannot
 * pick up a second, different headline from the scene.
 */
export function cleanScene(raw: string): string {
  // A quoted span becomes a sentence break, so the sentence introducing it goes and the next one stays.
  const flat = raw.replace(/["\u201c][^"\u201d]*["\u201d]/g, " . ").replace(/\s+/g, " ").trim();
  const sentences = flat.match(/[^.!?]+[.!?]*/g) ?? [];
  return sentences
    .map((x) => x.trim())
    .filter((x) => x && !/\b(headline|caption|slogan|tagline|text|words?|typography|overlay|reads?|says?)\b/i.test(x) && !/["“”]/.test(x))
    .join(" ");
}

/** A second, cheap opinion on whether the scene shows what the caption is about. Fails open if the check itself errors. */
async function sceneMatchesCaption(
  post: { title?: string | null; content?: string | null },
  subject: string,
  scene: string,
): Promise<{ ok: boolean; reason: string }> {
  try {
    const out = await callAIJson<{ ok?: boolean; reason?: string }>({
      model: MODELS.fast,
      source: "ad-scene-check",
      maxTokens: 120,
      messages: [
        { role: "system", content: `You check that an ad picture is about the social post it accompanies. Someone who reads only the caption and then sees this scene must think "yes, that is what the post is about". Reject scenes that only share a general mood, or that show something the caption never mentions (for example a suitcase or travel when the caption is about check-ins or emergency contacts). Return JSON: {"ok": true|false, "reason": "one short sentence, what is missing"}.` },
        { role: "user", content: `Caption:\n${(post.content || post.title || "").slice(0, 900)}\n\nIntended subject: ${subject}\n\nScene: ${scene}` },
      ],
    });
    return { ok: out.ok !== false, reason: String(out.reason ?? "").slice(0, 200) || "does not show the caption's subject" };
  } catch (e) {
    console.warn("[ad] scene check failed, accepting the scene:", e instanceof Error ? e.message : e);
    return { ok: true, reason: "" };
  }
}

async function writeAdIdea(
  client: { business_name: string; industry?: string | null },
  post: { title?: string | null; content?: string | null },
  prefs: CreativeImagePrefs & { ui_brief?: string },
  hasScreens: boolean,
  recentConcepts: string[],
  retryNote?: string,
): Promise<AdIdea | null> {
  const overused = overusedMotifs(recentConcepts);
  const facts = [
    prefs.business_summary,
    prefs.services?.length ? `Services: ${prefs.services.join(", ")}` : "",
    (prefs as any).target_audience ? `Audience: ${typeof (prefs as any).target_audience === "string" ? (prefs as any).target_audience : JSON.stringify((prefs as any).target_audience).slice(0, 300)}` : "",
    prefs.verified_facts?.length ? `Verified facts: ${prefs.verified_facts.join("; ")}` : "",
    prefs.location ? `Location: ${prefs.location}` : "",
  ].filter(Boolean).join("\n");
  try {
    const out = await callAIJson<Partial<AdIdea> & { subject?: string }>({
      model: MODELS.creative,
      source: "ad-creative-idea",
      maxTokens: 450,
      messages: [
        { role: "system", content: `${playbook("fb-ig-ad")}\nReturn JSON: {"subject": "the ONE concrete thing, action or situation this caption is actually about, in 6 to 14 words, taken from the caption itself and not its general mood (e.g. 'a woman texting her trip itinerary to three friends'); a travel or suitcase scene is wrong unless the caption is about travel", "angle": "one of pain point | outcome | identity | curiosity, with a few words on how", "scene": "3 to 4 sentences that visibly show the subject: who is in frame and what they are doing, where, the moment, the light, and how the product is shown. Describe only the picture: no headline, no quoted words, no mention of any text"}.` },
        { role: "user", content: [
          `Business: ${client.business_name}${client.industry ? ` (${client.industry})` : ""}`,
          facts,
          `Post title: ${post.title || "(none)"}`,
          `Post caption:\n${(post.content || "").slice(0, 1200)}`,
          hasScreens || prefs.ui_brief ? "The product screen may appear on a phone or laptop in the scene (its content is supplied separately; do not describe the screen's interface in the scene)." : "Do not show any device screen with an interface; show the product through the people and the moment.",
          prefs.image_never?.length ? `Never show: ${prefs.image_never.join("; ")}.` : "",
          overused.length ? `Recent images already leaned on ${overused.join(", ")}. Avoid them.` : "",
          retryNote ? `Your last scene was rejected because: ${retryNote}. Show the caption's own subject this time.` : "",
        ].filter(Boolean).join("\n") },
      ],
    });
    const scene = cleanScene(String(out.scene ?? ""));
    const angle = String(out.angle ?? "").replace(/\|/g, "/").trim();
    const subject = String(out.subject ?? "").replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
    if (scene.length <= 40 || subject.length < 8) return null;
    // The picture has to be about this caption, not a pretty scene that happens to fit the brand.
    const verdict = await sceneMatchesCaption(post, subject, scene);
    if (!verdict.ok) {
      if (!retryNote) {
        console.warn(`[ad] scene did not match the caption (${verdict.reason}); rewriting once`);
        return writeAdIdea(client, post, prefs, hasScreens, recentConcepts, verdict.reason);
      }
      console.warn(`[ad] scene still did not match the caption (${verdict.reason}); using the plain photo path`);
      return null;
    }
    return { angle: angle || "outcome", scene: `${subject}. ${scene}` };
  } catch (e) {
    console.warn("[ad] idea failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

export interface AdPromptArgs {
  businessName: string;
  tagline: string | null;
  product: string;
  angle: string;
  scene: string;
  design: BrandDesign;
  uiBrief: string | null;
  refs: Pick<AdRef, "kind">[];
  cta: string | null;
  location?: string;
  never: string[];
}

/** The complete ad brief for the image model. Pure, so the structure is tested. */
export function assembleAdPrompt(a: AdPromptArgs): string {
  const hasLogo = a.refs.some((r) => r.kind === "logo");
  const screens = a.refs.filter((r) => r.kind === "product").length;
  const serif = a.design.font && /serif/i.test(a.design.font) && !/sans/i.test(a.design.font) ? ", a refined serif" : "";
  const palette = a.design.hex.map((h, i) => `${h} (${a.design.colours[i] ?? "brand colour"})`).join(", ");
  const refLines = [
    hasLogo ? "Reference image 1 is the brand's logo mark. If the mark appears at all (a small badge, a sticker, an app icon), reproduce it faithfully; never invent any other logo." : "",
    screens ? `The ${screens === 1 ? "other reference image is a" : "other reference images are"} real screen${screens === 1 ? "" : "s"} of the product. Wherever a device screen is visible it must show exactly this interface: same layout, colours and wording, never a different one.` : "",
  ].filter(Boolean);
  return [
    "A finished Facebook and Instagram feed advertising creative, 4:5 portrait. A complete, campaign-ready ad that reads at a glance on a phone, not a text-free lifestyle image.",
    `Brand: ${a.businessName}${a.tagline ? ` (${a.tagline})` : ""}.`,
    `Product/service: ${a.product}.`,
    `Marketing angle: ${a.angle}.`,
    `Headline (visible, exactly these words, spelled exactly, the ONLY headline): "${a.design.headline}". Do not draw the quotation marks.`,
    a.cta ? `Call-to-action (visible, exactly these words): "${a.cta}", on a clear high-contrast rounded pill in the lower third.` : "No button, no call-to-action pill, no other text.",
    `Visual direction: ${a.scene}`,
    screens ? "Product on screen: the real product screen from the reference images, seamless in the scene, not salesy." : a.uiBrief ? `Product on screen: a phone showing the app interface described here, simple and legible, never cluttered: ${a.uiBrief}` : "",
    ...refLines,
    `Palette: ${palette}. Build the whole image in these colours (light, clothing, props, surroundings) graded like a campaign, never a flat wash.${a.design.mood.length ? ` Mood: ${a.design.mood.join(", ")}.` : ""}`,
    `Typography: bold, high-contrast headline in a typeface closely matching ${a.design.font ?? "a clean sans-serif"}${serif}, in ${a.design.paper} or ${a.design.ink}, whichever reads best, set into the top third over a calm area with a soft shadow or tonal contrast. Clear message hierarchy: the headline first, then the product, then the brand. Accessible contrast. Key content stays inside the central 80% of the frame, with safe space so the text stays legible on mobile.`,
    `Realism: ${REALISM}`,
    a.location ? `Place: setting, people and architecture plausibly belong in ${a.location}.` : "",
    `Avoid: ${AI_TELLS}; ${CLICHES}; fake interface chrome; prices, offers and deadlines; any text other than the headline${a.cta ? " and the call-to-action" : ""}.`,
    a.never.length ? `Never show: ${a.never.join("; ")}.` : "",
  ].filter(Boolean).join("\n");
}

export async function buildAdImage(
  client: { id?: string; business_name: string; industry?: string | null; context_profile?: Record<string, unknown> | null },
  post: { title?: string | null; content?: string | null },
  refs: AdRef[],
  recent: RecentImage[] = [],
  fixedConcept?: string,
): Promise<CreativeImageResult & { fallbackPrompt?: string }> {
  const prefs = (client.context_profile ?? {}) as CreativeImagePrefs & { ui_brief?: string; ad_cta?: string };
  const design = prefs.brand_design!;
  const recentConcepts = recent.map((r) => r.concept).filter((c): c is string => !!c).slice(0, 6);
  const stored = fixedConcept ? { angle: fixedConcept.split(" | ")[0], scene: fixedConcept.split(" | ").slice(1).join(" | ") || fixedConcept } : null;
  // Free text from the client profile goes into the prompt: one line, capped, so it cannot carry extra instructions.
  const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const idea = stored ?? await writeAdIdea(client, post, prefs, refs.some((r) => r.kind === "product"), recentConcepts);
  if (!idea) return { prompt: "", styleId: null, concept: null, usedFallback: true };
  const product = prefs.services?.length ? prefs.services.slice(0, 3).join(", ") : (prefs.business_summary ?? client.business_name).slice(0, 160);
  const args: AdPromptArgs = {
    businessName: client.business_name,
    tagline: null,
    product,
    angle: idea.angle,
    scene: idea.scene,
    design,
    uiBrief: oneLine(prefs.ui_brief, 300) || null,
    refs,
    cta: oneLine(prefs.ad_cta, 28) || null,
    location: prefs.location,
    never: Array.isArray(prefs.image_never) ? prefs.image_never.filter(Boolean) : [],
  };
  // The same ad without reference pictures, for when OpenAI rejects one of them.
  const fallbackPrompt = refs.length ? assembleAdPrompt({ ...args, refs: [] }) : undefined;
  return { prompt: assembleAdPrompt(args), fallbackPrompt, styleId: "ad_template", concept: `${idea.angle} | ${idea.scene}`, usedFallback: false };
}
