// deno-lint-ignore-file no-explicit-any
// One way to turn a post into an image, for every caller. The scheduled pipeline's two
// paths (generate-social-images-batch, sync-fill-missing-images) and the client portal's
// AI Post Composer used to each wire these steps by hand, and drifted: the composer
// quietly lost the brand design, the ad template and the image history. Now they differ
// only in what they do with the plan: the batch submits it to OpenAI's Batch API, the
// others generate straight away.
//
//   brand design -> ad template (logo + product screens as references) on Instagram and
//   Facebook -> recent-image history for variety -> prompt -> canvas
import { buildCreativeImage, type CreativeImageResult, type RecentImage } from "./creativeImagePrompt.ts";
import { adModeOn, buildAdImage, loadAdReferences, type AdRef } from "./adCreative.ts";
import { withBrandDesign } from "./brandDesign.ts";
import { editGptImage, generateGptImage } from "../../ai/gptImage.ts";

export const AD_PLATFORMS = ["instagram", "facebook"];

/** A concept saved by an earlier attempt, reused so a retry skips the LLM call. */
export interface StoredConcept { concept: string; styleId?: string | null }

export interface PlanOptions {
  /** The client's recent images, newest first. The caller owns and updates it. */
  ledger: RecentImage[];
  stored?: StoredConcept;
  /** The client rejected the stored concept: write a new one instead of reusing it. */
  regenerate?: boolean;
  /** Reference pictures for the ad template. The caller can cache these per client. */
  loadRefs?: () => Promise<AdRef[]>;
  /** Keep the references' total size under this, logo first (an edits batch is inlined as base64). */
  maxRefBytes?: number;
  /** Ask before taking an ad slot; false defers the whole post to a later run. */
  canTakeAdSlot?: () => boolean;
}

export interface PostImagePlan {
  /** True when the post should wait for a later run (the caller's ad-slot budget is used up). */
  deferred: boolean;
  prompt: string;
  concept: string | null;
  styleId: string | null;
  /** The ad template was used (as opposed to a plain creative image). */
  isAd: boolean;
  /** Reference pictures to edit from; empty unless this is an ad with references. */
  refs: AdRef[];
  /** The same ad brief without references, for when OpenAI rejects one of them. */
  fallbackPrompt?: string;
  /** The brand-design headline written for this post, if the client has a brand design. */
  headline: string | null;
  /** Which platform's canvas to render on: the ad template always uses the 4:5 feed canvas. */
  canvas: string;
}

export interface PlanDeps {
  withBrandDesign: typeof withBrandDesign;
  adModeOn: typeof adModeOn;
  loadAdReferences: typeof loadAdReferences;
  buildAdImage: typeof buildAdImage;
  buildCreativeImage: typeof buildCreativeImage;
}
const REAL_DEPS: PlanDeps = { withBrandDesign, adModeOn, loadAdReferences, buildAdImage, buildCreativeImage };

export async function planPostImage(
  supabase: any,
  client: { id: string; business_name: string; industry?: string | null; context_profile?: Record<string, unknown> | null },
  post: { title?: string | null; content?: string | null; platform: string },
  opts: PlanOptions,
  deps: PlanDeps = REAL_DEPS,
): Promise<PostImagePlan> {
  const designed = await deps.withBrandDesign(supabase, client as any, post as any);
  const adSlot = deps.adModeOn(designed.context_profile as any) && AD_PLATFORMS.includes(post.platform);
  if (adSlot && opts.canTakeAdSlot && !opts.canTakeAdSlot()) {
    return { deferred: true, prompt: "", concept: null, styleId: null, isAd: false, refs: [], headline: null, canvas: post.platform };
  }

  let refs: AdRef[] = [];
  if (adSlot) {
    refs = opts.loadRefs ? await opts.loadRefs() : await deps.loadAdReferences(supabase, client.id);
    if (opts.maxRefBytes != null) {
      let used = 0;
      refs = refs.filter((r) => (used += r.bytes.length) <= opts.maxRefBytes!);
    }
  }

  const storedAd = !opts.regenerate && opts.stored?.styleId === "ad_template" ? opts.stored.concept : undefined;
  const adBuilt = adSlot ? await deps.buildAdImage(designed as any, post, refs, opts.ledger, storedAd) : null;
  const isAd = !!adBuilt && !adBuilt.usedFallback;
  // A saved ad concept is not a creative-image concept, and a rejected one must not be reused.
  const reuse = opts.regenerate || opts.stored?.styleId === "ad_template" ? undefined : opts.stored;
  const built: CreativeImageResult & { fallbackPrompt?: string } =
    isAd ? adBuilt! : await deps.buildCreativeImage(designed as any, post as any, opts.ledger, reuse as any);

  return {
    deferred: false,
    prompt: built.prompt,
    concept: built.concept,
    styleId: built.styleId,
    isAd,
    refs: isAd ? refs : [],
    fallbackPrompt: isAd ? adBuilt!.fallbackPrompt : undefined,
    headline: ((designed.context_profile as any)?.brand_design?.headline as string | undefined) ?? null,
    canvas: isAd ? "instagram" : post.platform,
  };
}

/**
 * Generate the plan's image now and return the raw base64. References go in through an
 * edit; if OpenAI rejects one (corrupt, unsupported, moderated) the same ad brief is
 * retried as a plain generation so one bad reference cannot strand the post.
 */
export async function generatePlannedImage(
  openaiKey: string,
  plan: Pick<PostImagePlan, "prompt" | "refs" | "fallbackPrompt" | "canvas">,
  promptOverride?: string,
): Promise<string> {
  const prompt = promptOverride ?? plan.prompt;
  if (!plan.refs.length) return await generateGptImage(openaiKey, prompt, plan.canvas);
  try {
    return await editGptImage(openaiKey, prompt, plan.canvas, plan.refs);
  } catch (e) {
    console.warn(`[ad] edit with references failed (${e instanceof Error ? e.message : e}); retrying without them`);
    if (!plan.fallbackPrompt) throw e;
    return await generateGptImage(openaiKey, plan.fallbackPrompt, plan.canvas);
  }
}
