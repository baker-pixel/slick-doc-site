import { callAIJson, MODELS } from "../../ai/ai.ts";
import { playbook } from "../../playbooks/index.ts";
import { buildBrandDna, hexName, overlayProblems, type BrandRow } from "./brandDna.ts";

// What the image model needs to design a post in a client's brand: the palette (as colour names),
// the typeface from their website, and the ONE headline to set into the picture.
// The model draws the whole image, headline included, so the text sits in the scene's light and depth
// instead of being stamped on top. Opt-in per client (context_profile.image_branding = true) for now.
// Returns null for clients that have not opted in or have no confirmed brand colours; those keep the plain photo.

export interface BrandDesign {
  headline: string;
  /** Colour names, brand's main colours first. */
  colours: string[];
  /** The same colours as #rrggbb, same order. */
  hex: string[];
  /** The light and dark ends of the palette, as names, for the text colour. */
  paper: string;
  ink: string;
  font: string | null;
  mood: string[];
}

export async function loadBrandDesign(
  supabase: any,
  client: { id: string; business_name: string; context_profile?: Record<string, unknown> | null },
  post: { title?: string | null; content?: string | null; platform: string },
): Promise<BrandDesign | null> {
  const profile = (client.context_profile ?? {}) as Record<string, any>;
  // Opt-in per client while the look is being proven: context_profile.image_branding = true.
  if (profile.image_branding !== true) return null;
  try {
    const { data: rows } = await supabase
      .from("brand_assets")
      .select("asset_type, name, file_path, file_url, is_primary, confirmed, metadata")
      .eq("client_account_id", client.id);
    const dna = buildBrandDna((rows ?? []) as BrandRow[]);
    if (!dna.ready) return null;

    const neverSay: string[] = Array.isArray(profile.never_say) ? profile.never_say.filter((x: unknown) => typeof x === "string") : [];
    const headline = await writeHeadline(client.business_name, post, dna.tone, dna.tagline, neverSay);
    if (!headline) return null;
    return {
      headline,
      colours: [...new Set(dna.colours.map(hexName))].slice(0, 3),
      hex: dna.colours.slice(0, 5),
      paper: hexName(dna.paper),
      ink: hexName(dna.ink),
      font: dna.font,
      mood: dna.tone,
    };
  } catch (e) {
    console.warn("[brand-design] skipped:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** The headline printed in the image: short, from the post's own point, checked in code. Null if no usable one. */
export async function writeHeadline(
  businessName: string,
  post: { title?: string | null; content?: string | null },
  tone: string[],
  tagline: string | null,
  neverSay: string[],
): Promise<string | null> {
  const system = `You write the short headline set into a social media image for ${businessName}.\n\n${playbook("post-image-headline")}\nReturn JSON: {"headline": string}.`;
  const user = [
    `Post title: ${post.title || "(none)"}`,
    `Post caption:\n${(post.content || "").slice(0, 1200)}`,
    `The post's opening line (build the headline from the post's own words and point, shortened, not from the brand's product pitch): ${(post.content || "").split(/\n/)[0].slice(0, 220)}`,
    tagline ? `Brand tagline (tone reference only, do not copy): ${tagline}` : "",
    tone.length ? `Brand tone: ${tone.join(", ")}` : "",
    neverSay.length ? `Never say: ${neverSay.slice(0, 12).join("; ")}` : "",
  ].filter(Boolean).join("\n");

  let problems: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await callAIJson<{ headline?: string }>({
      model: MODELS.fast,
      source: "brand-design-headline",
      maxTokens: 120,
      messages: [
        { role: "system", content: system },
        { role: "user", content: attempt === 0 ? user : `${user}\n\nYour last answer was rejected: ${problems.join("; ")}. Fix exactly that.` },
      ],
    });
    const headline = String(out.headline ?? "").trim();
    problems = overlayProblems({ headline, cta: "" }, post, neverSay);
    if (!problems.length) return headline;
  }
  console.warn("[brand-design] headline rejected twice:", problems.join("; "));
  return null;
}

/** The client row with this post's brand design merged into its profile, ready for buildCreativeImage. */
export async function withBrandDesign<T extends { id: string; business_name: string; context_profile?: Record<string, unknown> | null }>(
  supabase: any,
  client: T,
  post: { title?: string | null; content?: string | null; platform: string },
): Promise<T> {
  const design = await loadBrandDesign(supabase, client, post);
  return design ? { ...client, context_profile: { ...(client.context_profile ?? {}), brand_design: design } } : client;
}
