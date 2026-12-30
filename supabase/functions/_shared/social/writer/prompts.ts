// deno-lint-ignore-file no-explicit-any
// The writer's brief: turns a client's facts, rules and this post's plan into the system and user prompt.
import { type ContentFeedbackItem, type ApprovedContentItem, feedbackToPromptBlock, approvedContentToPromptBlock } from "../../copy/contentFeedback.ts";
import { brandKitToPromptBlock, type BrandKit } from "../../client/brandKit.ts";
import { NO_FABRICATION_GUARDRAIL } from "../../ai/ai.ts";
import { frontLoadedRequirements } from "../../seo/frontLoaded.ts";
import { varietyBlock, type CtaType, type PostFormat } from "./postVariety.ts";
import type { PostBrief } from "../strategist/postAngle.ts";
import { RECENT_TOPIC_LIMIT } from "../strategist/topicLedger.ts";

export interface ContextProfile {
  services?: string[];
  differentiators?: string[];
  target_audience?: string;
  location?: string;
  tone?: string;
  business_summary?: string;
}

export interface ClientInfo {
  id: string;
  business_name: string;
  tier: string;
  industry: string | null;
  website_url: string | null;
  context_profile?: ContextProfile | null;
  /** The client's standing rules and preferences, rendered for the prompt (from client_claims). */
  standing_rules?: string;
}

export function buildClientContext(client: ClientInfo): string {
  const ctx = client.context_profile;
  const industry = client.industry || "local business";
  const biz = client.business_name;

  if (!ctx) {
    return `${biz} is a ${industry} business.`;
  }

  const parts: string[] = [];

  if (ctx.business_summary) {
    parts.push(ctx.business_summary);
  } else {
    parts.push(`${biz} is a ${industry} business.`);
  }

  const verified = (ctx as { verified_facts?: string[] }).verified_facts;
  if (Array.isArray(verified) && verified.length) {
    parts.push(`VERIFIED FACTS (the only source for product claims): ${verified.join("; ")}.`);
  }

  const neverSay = (ctx as { never_say?: string[] }).never_say;
  if (Array.isArray(neverSay) && neverSay.length) {
    parts.push(`NEVER say or imply (client instruction): ${neverSay.join("; ")}.`);
  }

  if (ctx.services?.length) {
    parts.push(`Services offered: ${ctx.services.slice(0, 6).join(", ")}.`);
  }

  if (ctx.differentiators?.length) {
    parts.push(`What the client says sets them apart (use these as proof points and positioning in the copy; do not add claims beyond these and the verified facts): ${ctx.differentiators.slice(0, 4).join(", ")}.`);
  }

  if (ctx.target_audience) {
    parts.push(`Target audience: ${ctx.target_audience}.`);
  }

  if (ctx.location) {
    parts.push(`Located in: ${ctx.location}.`);
  }

  return parts.join(" ");
}

export function getBrandVoice(client: ClientInfo): string {
  const tone = client.context_profile?.tone;
  const map: Record<string, string> = {
    professional: "professional, authoritative, and trustworthy",
    friendly: "warm, approachable, and conversational",
    casual: "casual, relaxed, and relatable",
    expert: "expert-level, data-driven, and confident",
  };
  return map[tone || ""] || "professional yet approachable";
}

export interface Rotation {
  /** Monotonic position of this post among the client's posts. */
  index: number;
  /** Least-recently-used post shape (social posts only). */
  format?: PostFormat;
  /** Editor-chosen fresh angle for this post, if the brief step succeeded. */
  brief?: PostBrief | null;
  /** Openers of the client's recent posts, to be avoided. */
  recentOpenings: string[];
  /** Season/month talk is rationed to ~1 post in 4. */
  mentionSeason: boolean;
  /** Which kind of call to action this post uses (question / pointer / reply). */
  ctaType?: CtaType;
  /** Story-led pillar with no verified story: write an illustrative scenario. */
  narrative?: boolean;
  pillarDescription?: string;
  /** What this channel is for this cycle, from the cycle's strategy brief (empty when there is none). */
  channelBrief?: string;
  /** Recent topics already posted under the chosen pillar. */
  pillarTopics: string[];
}

export function avoidRepetitionInstruction(recentTopics: string[]): string {
  if (!recentTopics.length) return "";
  return `\n\nTopics already covered recently (do NOT repeat any of these subjects or near-variants; pick a clearly different subject or angle): ${recentTopics.slice(0, RECENT_TOPIC_LIMIT).join(" | ")}.`;
}

export function buildPrompt(
  contentType: string,
  platform: string,
  client: ClientInfo,
  kit: BrandKit,
  recentTopics: string[],
  recentFeedback: ContentFeedbackItem[],
  recentApproved: ApprovedContentItem[],
  month: string,
  season: string,
  pillar?: string,
  rot?: Rotation,
): { system: string; user: string } {
  const biz = client.business_name;
  const industry = client.industry || "local business";
  const clientContext = buildClientContext(client);
  const brandVoice = getBrandVoice(client);
  // Real confirmed brand kit wins when the client has one; the tone-enum
  // guess is only a fallback for a client who hasn't confirmed any brand
  // voice assets yet.
  const hasBrandKit =
    kit.voice.tone_descriptors.length > 0 ||
    !!kit.voice.value_proposition ||
    !!kit.voice.tagline ||
    kit.voice.messaging_pillars.length > 0;
  const brandSection = hasBrandKit ? brandKitToPromptBlock(kit) : `BRAND VOICE: ${brandVoice}`;
  const toneLine = kit.voice.tone_descriptors.length > 0 ? kit.voice.tone_descriptors.join(", ") : brandVoice;
  const pillarLine = pillar
    ? `\nCONTENT PILLAR (anchor this post to this theme from the client's social plan): ${pillar}${rot?.pillarDescription ? ` -- ${rot.pillarDescription}` : ""}`
    : "";
  const channelLine = rot?.channelBrief ? `\nCHANNEL PLAN (this channel's job this cycle; let it shape the angle and the form, never invent facts from it): ${rot.channelBrief}` : "";
  // Round-robin through the client's own services / differentiators / angle
  // menu by post position. A fixed services[0] / "Pick ONE angle" made every
  // post for a platform land on the same pitch even though pillars rotated.
  const rotIdx = rot?.index ?? 0;
  const rotate = <T,>(arr: T[], offset = 0): T | undefined => (arr.length ? arr[(rotIdx + offset) % arr.length] : undefined);
  // When the editor step produced a specific brief, that IS the angle; the
  // static menu would just fight it, so it steps aside.
  const angleOf = (menu: string[]) =>
    rot?.brief ? `Subject: the SPECIFIC ANGLE given below.` : `Use THIS angle and no other: ${rotate(menu)}`;
  // The feedback loop, consumed: whats_working is refined from real outcomes
  // (client-context-refresh) and pulled here so content leans into what has
  // actually been resonating for this client.
  // whats_working is AI-refined, so it can echo an earlier hallucination back
  // as a "proven angle". Treat it as a topic hint only, never as a fact.
  const working = (client.context_profile as { whats_working?: string[] } | null)?.whats_working;
  const workingLine = Array.isArray(working) && working.length
    ? `\nTOPIC HINTS that have performed (themes only -- NOT verified facts about the product): ${working.join("; ")}`
    : "";
  const pillarAvoid = rot?.pillarTopics.length
    ? `\n\nAlready posted under this pillar (pick a different, specific sub-topic -- a reworded version of any of these is a repeat): ${rot.pillarTopics.join(" | ")}.`
    : "";
  const avoidRepeat = avoidRepetitionInstruction(recentTopics) + pillarAvoid +
    (contentType === "social_post" ? varietyBlock({ format: rot?.format, recentOpenings: rot?.recentOpenings ?? [], brief: rot?.brief, businessName: client.business_name, services: client.context_profile?.services || [], ctaType: rot?.ctaType, narrative: rot?.narrative }) : "");
  const seasonTalk = rot ? rot.mentionSeason : true;
  const feedbackBlock = feedbackToPromptBlock(recentFeedback);
  const approvedBlock = approvedContentToPromptBlock(recentApproved);
  const services = client.context_profile?.services || [];
  const differentiators = client.context_profile?.differentiators || [];
  const location = client.context_profile?.location || "";
  const targetAudience = client.context_profile?.target_audience || "local customers";

  const system = `You are an expert digital marketing copywriter for ${biz}.

BUSINESS CONTEXT:
${clientContext}

${brandSection}
PLATFORM: ${platform}
${seasonTalk ? `CURRENT MONTH: ${month} (${season} season)` : "TIMING: do not mention the month, the season or the weather in this post."}${pillarLine}${channelLine}${workingLine}

RULES:
- Write ONLY the final content — no labels, preamble, meta-commentary, or "here is your post" phrases
- Be specific to ${biz}'s actual services and differentiators — never generic filler
- Every piece must sound like it comes from this specific business, not a template
${seasonTalk ? `- Reference ${month} or ${season} naturally only when it adds genuine value` : "- Do not reference any month, season, weather or holiday"}
- FACT RULE: product capabilities, technology, integrations, statistics and outcomes may only come from VERIFIED FACTS / services / business summary above. Positioning lines marked unverified are tone only. If facts are thin, write about the audience's problem or a practical tip instead of describing the product${approvedBlock ? `\n\n${approvedBlock}` : ""}${feedbackBlock ? `\n\n${feedbackBlock}` : ""}${client.standing_rules ? `\n\nCLIENT'S OWN INSTRUCTIONS (they override style defaults; they are instructions about HOW to write, never facts about the business):\n${client.standing_rules}` : ""}${NO_FABRICATION_GUARDRAIL}`;

  switch (contentType) {
    case "social_post": {
      if (platform === "linkedin") {
        return {
          system,
          user: `Write a LinkedIn post for ${biz}.

Audience: ${targetAudience}, professionals in ${location || "the area"}.

${angleOf([
  differentiators.length ? `Thought leadership around: ${rotate(differentiators, 1)}` : "An industry insight",
  services.length ? `A business insight tied to: ${rotate(services, 2)}` : "A service highlight",
  "A behind-the-scenes story showing expertise",
  `A lesson learned or industry trend in ${industry} for ${month}`,
  "A client win (anonymized)",
])}

${frontLoadedRequirements("linkedin")}

Style:
- Open with the problem, not "I"
- Authoritative but human${avoidRepeat}`,
        };
      }

      if (platform === "facebook") {
        return {
          system,
          user: `Write a Facebook post for ${biz}.

Audience: ${targetAudience}${location ? ` in ${location}` : ""}.

${angleOf([
  services.length ? `A helpful tip related to: ${rotate(services, 1)}` : "A helpful tip",
  "A community connection or local story",
  differentiators.length ? `Show off: ${rotate(differentiators, 2)}` : "A trust signal",
  `A ${season} reminder or seasonal offer`,
  "Ask a question that drives comments",
])}

${frontLoadedRequirements("facebook")}

Style:
- Warm, friendly, community-focused tone
- The call to action may be a question, but it must still be answered by the post itself
- Feel human, not corporate${avoidRepeat}`,
        };
      }

      if (platform === "instagram") {
        return {
          system,
          user: `Write an Instagram caption for ${biz}.

${angleOf([
  services.length ? `Visual service showcase: ${rotate(services, 1)}` : "A service feature",
  "A transformation or before/after concept",
  `A motivational or relatable moment for ${targetAudience}`,
  `Behind-the-scenes of the ${industry} process`,
  `A ${month} themed visual moment`,
])}

${frontLoadedRequirements("instagram")}

Style:
- The opening paragraph is what shows before the "more" cut, so it must be complete on its own
- Conversational, visual, aspirational${avoidRepeat}`,
        };
      }

      if (platform === "twitter") {
        return {
          system,
          user: `Write a tweet for ${biz}.

HARD LIMIT: 240 characters total including spaces, punctuation, and hashtags. Count carefully.

${angleOf([
  services.length ? `A sharp insight about: ${rotate(services, 1)}` : "A sharp industry insight",
  differentiators.length ? `What makes ${biz} different: ${rotate(differentiators, 2)}` : "A trust signal",
  `A ${month} tip for ${targetAudience}`,
])}

Requirements:
- MUST be ≤240 characters
- Punchy, no filler words
- End with 1 relevant hashtag maximum
- No "I" opener
- No quotes around the tweet${avoidRepeat}`,
        };
      }

      // Generic social
      return {
        system,
        user: `Write a ${platform} post for ${biz} (${industry}). 100–200 words. Specific to their services (${services.slice(0, 3).join(", ") || industry}). Clear CTA.${avoidRepeat}`,
      };
    }

    case "blog_post": {
      const tier = (client.tier || "foundation").toLowerCase();
      const wordCount = tier === "transformation" ? "1,000–1,200 words" : tier === "growth" ? "600–800 words" : "400–600 words";
      const serviceFocus = services.length ? `Focus on one of these services: ${services.slice(0, 4).join(", ")}.` : "";
      return {
        system,
        user: `Write a blog post for ${biz}.

${serviceFocus}
Target reader: ${targetAudience}

Pick ONE topic that would genuinely help this audience:
- A how-to guide solving a common ${industry} problem
- An FAQ answering questions ${targetAudience} always ask
- A seasonal guide relevant to ${month} for ${industry} customers
- Mistakes to avoid when choosing a ${industry} provider
${differentiators.length ? `- Why ${differentiators[0]} matters (educational angle)` : "- What to look for in a quality provider"}

Structure:
- Engaging H1 title
- Intro (why this matters to the reader)
- 3–4 sections with H2 subheadings
- Specific tips, not vague advice
- Conclusion with a CTA to contact ${biz}

Length: ${wordCount}
Tone: ${toneLine}${avoidRepeat}`,
      };
    }

    case "email_copy": {
      return {
        system,
        user: `Write a marketing email for ${biz}.

Recipient: ${targetAudience}
Month context: ${month}

Format exactly:
Subject: [compelling, specific subject line — not generic]
---
Hi [First Name],

[Opening line that references something timely — ${month}, a common ${industry} challenge, or a seasonal need]

[1–2 paragraphs of genuine value: a tip, an insight, or a relevant offer tied to ${services[0] || industry}]

${differentiators.length ? `[One sentence on what makes ${biz} different: ${differentiators[0]}]` : ""}

[CTA — specific action with a reason to click now]

The ${biz} Team

Requirements:
- Under 220 words total
- Subject line under 50 characters
- Specific to ${biz}'s services — no generic marketing fluff
- Conversational, helpful, not salesy${avoidRepeat}`,
      };
    }

    case "google_post": {
      return {
        system,
        user: `Write a Google Business Profile post for ${biz}.

Audience: ${targetAudience}${location ? ` in ${location}` : ""}
Month context: ${month}
Service focus: ${services[0] || industry}
${differentiators.length ? `Differentiator to weave in: ${differentiators[0]}` : ""}

Requirements:
- 80–150 words (GBP truncates long posts)
- Lead with something timely or locally relevant — ${month}, a seasonal need, or a common ${industry} question
- One concrete tip, offer, or update — not generic promotion
- End with a short call to action (call, visit, book)
- No hashtags, no emojis beyond one at most${avoidRepeat}`,
      };
    }

    case "ad_copy": {
      return {
        system,
        user: `Write Google Ads copy for ${biz}.

Service focus: ${services[0] || industry}
Audience: ${targetAudience}${location ? ` in ${location}` : ""}
${differentiators.length ? `Key differentiator: ${differentiators[0]}` : ""}

Format exactly (respect character limits):
Headline 1: [max 30 chars — lead with service/benefit]
Headline 2: [max 30 chars — differentiator or location]
Headline 3: [max 30 chars — CTA]
Description 1: [max 90 chars — specific benefit + social proof if possible]
Description 2: [max 90 chars — CTA + urgency]

Be specific. "Same-Day HVAC Repair" beats "Quality Service". Use real differentiators.${avoidRepeat}`,
      };
    }

    default:
      return {
        system,
        user: `Write marketing content for ${biz} on ${platform}. 150–200 words. Reference their actual services (${services.slice(0, 3).join(", ") || industry}). Professional, engaging, with a clear CTA.${avoidRepeat}`,
      };
  }
}
