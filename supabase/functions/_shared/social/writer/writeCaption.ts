// deno-lint-ignore-file no-explicit-any
// Writes one caption: builds the prompt, calls the model, applies the format and length rules.
import { callAI, MODELS } from "../../ai/ai.ts";
import { playbook } from "../../playbooks/index.ts";
import { getClientBrandKit } from "../../client/brandKit.ts";
import { cleanGeneratedText } from "../../core/textSanitize.ts";
import { replaceEmDashes } from "../../copy/aiTells.ts";
import type { ContentFeedbackItem, ApprovedContentItem } from "../../copy/contentFeedback.ts";
import { checkFrontLoaded, frontLoadedRetryNote, isFrontLoadedPlatform, stripInDepthLabel } from "../../seo/frontLoaded.ts";
import { buildPrompt, type ClientInfo, type Rotation } from "./prompts.ts";

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const SEASONS: Record<number, string> = { 0:"winter",1:"winter",2:"spring",3:"spring",4:"spring",5:"summer",6:"summer",7:"summer",8:"fall",9:"fall",10:"fall",11:"winter" };

export async function generateContent(
  supabase: any,
  slot: any,
  client: ClientInfo,
  recentTopics: string[],
  recentFeedback: ContentFeedbackItem[],
  recentApproved: ApprovedContentItem[],
  _apiKey: string,
  pillar?: string,
  rot?: Rotation,
): Promise<string> {
  // Month/season of when the post will PUBLISH, not when it's drafted -- drafts
  // are written weeks ahead, so "now" gave 1 Oct posts a "September tip".
  const when = slot.scheduled_for ? new Date(slot.scheduled_for) : new Date();
  const month = MONTHS[when.getUTCMonth()];
  const season = SEASONS[when.getUTCMonth()];

  // Confirmed brand assets (logo colors, voice, pillars, "never say" list)
  // the client set up in "Verify Brand Assets" -- previously this generator
  // only had context_profile's 4-value tone enum, ignoring brand_assets
  // entirely even though the onboarding content generator already used it.
  const kit = await getClientBrandKit(supabase, client.id);

  const built = buildPrompt(slot.content_type, slot.platform, client, kit, recentTopics, recentFeedback, recentApproved, month, season, pillar, rot);
  const user = built.user;
  // Social posts also get the shared craft rules (playbooks/social-post.md); copyViolations enforces them after.
  const system = slot.content_type === "social_post" ? `${built.system}\n\n${playbook("social-post")}` : built.system;

  // Short-form platforms need fewer tokens — prevents the model padding to fill context
  const PLATFORM_MAX_TOKENS: Record<string, number> = {
    // 120 was too tight for gpt-oss reasoning overhead -- retry-growth (in
    // callAI) never got enough headroom before exhausting retries. 300 gives
    // it real room to grow (300 -> 600 -> 1200) before giving up.
    twitter: 300,
    instagram: 600,
    facebook: 600,
    linkedin: 700,
  };
  const maxTokens = PLATFORM_MAX_TOKENS[slot.platform] ?? 1200;

  const draft = async (prompt: string): Promise<string> => {
    const text = (await callAI({
      source: "fill-scheduled-content",
      promptId: `scheduled-content.${slot.content_type}.v1`,
      clientId: client.id,
      system,
      prompt,
      maxTokens,
      temperature: 0.85,
      // MODELS.default (gpt-oss-120b) intermittently still burns the whole
      // token budget on hidden reasoning even after max_tokens growth --
      // 24 final failures ("AI returned empty response") over the last 2
      // weeks. fallbackModels was already supported by callAI but no caller
      // ever set it, so a stuck primary model just retried itself. MODELS.fast
      // (gpt-oss-20b) is smaller and less prone to the same runaway reasoning.
      fallbackModels: [MODELS.fast],
    })).trim();
    if (!text) throw new Error("No content returned from AI");
    // Strip invisible chars / non-breaking hyphens and repair a garbled brand name
    // before anything is stored, QA'd, approved or published.
    const cleaned = cleanGeneratedText(text, client.business_name);
    // Em dashes are fixed in code for social posts (copy/aiTells.ts), not sent back for a rewrite.
    return slot.content_type === "social_post" ? replaceEmDashes(cleaned) : cleaned;
  };

  let content = await draft(user);

  // Front-loaded format: the opening paragraph must be the whole message. The prompt asks for
  // it, but models drift, so check it and allow ONE rewrite with the exact problems named. A
  // second miss is kept rather than failing the slot (a failed slot is retried next run and
  // costs tokens each time); the length safety net below still bounds it.
  if (slot.content_type === "social_post" && isFrontLoadedPlatform(slot.platform)) {
    const first = checkFrontLoaded(content, slot.platform);
    if (!first.ok) {
      console.warn(`Front-loaded check failed for ${slot.platform} (${client.id}): ${first.problems.join("; ")}`);
      try {
        const retry = await draft(user + frontLoadedRetryNote(first.problems));
        const second = checkFrontLoaded(retry, slot.platform);
        if (second.ok || second.problems.length < first.problems.length) content = retry;
        if (!second.ok) console.warn(`Front-loaded retry still off for ${slot.platform} (${client.id}): ${second.problems.join("; ")}`);
      } catch (e) {
        console.warn("Front-loaded retry failed, keeping first draft:", e instanceof Error ? e.message : e);
      }
    }
  }
  if (slot.content_type === "social_post" && isFrontLoadedPlatform(slot.platform)) content = stripInDepthLabel(content);
  const originalLength = content.length;

  // Hard-enforce character limits — safety net after generation
  const CHAR_LIMITS: Record<string, number> = {
    twitter: 270,
    instagram: 2200,
    linkedin: 2900,
    facebook: 63000,
  };
  const charLimit = CHAR_LIMITS[slot.platform];
  if (charLimit && content.length > charLimit) {
    const cut = content.slice(0, charLimit);
    const sentenceEnd = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "), cut.lastIndexOf(".\n"));
    if (sentenceEnd > charLimit * 0.5) {
      content = cut.slice(0, sentenceEnd + 1).trim(); // a clean sentence, no ellipsis
    } else {
      const truncated = content.slice(0, charLimit - 3);
      const lastSpace = truncated.lastIndexOf(" ");
      content = (lastSpace > charLimit * 0.8 ? truncated.slice(0, lastSpace) : truncated) + "…";
    }
    console.warn(`Content for ${slot.platform} truncated from ${originalLength} to ${content.length} chars`);
  }

  return content;
}
