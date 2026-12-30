// The copy checks every social caption goes through, first draft or rewrite.
import { cleanGeneratedText } from "../../core/textSanitize.ts";
import { replaceEmDashes } from "../../copy/aiTells.ts";
import { checkFrontLoaded, isFrontLoadedPlatform, stripInDepthLabel } from "../../seo/frontLoaded.ts";
import { copyViolations, stripTrailingEllipsis, type CopyContext } from "./postVariety.ts";

export const SOCIAL_PLATFORMS = new Set(["facebook", "instagram", "twitter", "linkedin"]);

const CHAR_LIMITS: Record<string, number> = { twitter: 270, instagram: 2200, linkedin: 2900, facebook: 63000 };

/** Hard character limit. Cuts at a sentence end where it can. */
export function fitToLimit(content: string, platform: string): string {
  const limit = CHAR_LIMITS[platform];
  if (!limit || content.length <= limit) return content;
  const cut = content.slice(0, limit);
  const sentenceEnd = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "), cut.lastIndexOf(".\n"));
  let out: string;
  if (sentenceEnd > limit * 0.5) {
    out = cut.slice(0, sentenceEnd + 1).trim(); // a clean sentence, no ellipsis
  } else {
    const truncated = content.slice(0, limit - 3);
    const lastSpace = truncated.lastIndexOf(" ");
    out = (lastSpace > limit * 0.8 ? truncated.slice(0, lastSpace) : truncated) + "…";
  }
  console.warn(`Content for ${platform} truncated from ${content.length} to ${out.length} chars`);
  return out;
}

/** Repairs that need no rewrite. */
export function finishCaption(text: string, platform: string, businessName: string): string {
  let out = replaceEmDashes(cleanGeneratedText(text.trim(), businessName));
  if (isFrontLoadedPlatform(platform)) out = stripInDepthLabel(out);
  return stripTrailingEllipsis(fitToLimit(out, platform));
}

/** Faults that need a rewrite. */
export function captionProblems(text: string, ctx: CopyContext & { platform: string }): string[] {
  const format = isFrontLoadedPlatform(ctx.platform) ? checkFrontLoaded(text, ctx.platform).problems : [];
  return [...copyViolations(text, ctx), ...format];
}
