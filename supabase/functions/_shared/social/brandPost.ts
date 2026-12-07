import { callAIJson, MODELS } from "../ai/ai.ts";
import { playbook } from "../playbooks/index.ts";
import { overlayProblems, type BrandDna, type OverlayCopy } from "./brandDna.ts";

const APP_URL = Deno.env.get("APP_URL") || "https://orangedoormarketing.com";

export interface OverlayInput {
  post: { title?: string | null; content?: string | null; platform: string };
  client: { business_name: string; industry?: string | null };
  dna: BrandDna;
  neverSay: string[];
}

/** Headline + button text for a post, checked; null when the model could not produce usable words. */
export async function writeOverlayCopy(inp: OverlayInput): Promise<OverlayCopy | null> {
  const system = `You write the short text printed on a social media image for ${inp.client.business_name}.\n\n${playbook("post-image-overlay")}\nReturn JSON: {"headline": string, "cta": string}.`;
  const user = [
    `Post title: ${inp.post.title || "(none)"}`,
    `Post caption:\n${(inp.post.content || "").slice(0, 1200)}`,
    `The post's opening line (the headline should come from the post's own words and point, shortened, not from the brand's product pitch): ${(inp.post.content || "").split(/\n/)[0].slice(0, 220)}`,
    inp.dna.tagline ? `Brand tagline (tone reference only, do not copy): ${inp.dna.tagline}` : "",
    inp.dna.tone.length ? `Brand tone: ${inp.dna.tone.join(", ")}` : "",
    inp.dna.ctaStyle ? `Call-to-action style: ${inp.dna.ctaStyle}` : "",
    inp.neverSay.length ? `Never say: ${inp.neverSay.slice(0, 12).join("; ")}` : "",
  ].filter(Boolean).join("\n");

  let problems: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await callAIJson<Partial<OverlayCopy>>({
      model: MODELS.fast,
      source: "brand-post-overlay-copy",
      maxTokens: 200,
      messages: [
        { role: "system", content: system },
        { role: "user", content: attempt === 0 ? user : `${user}\n\nYour last answer was rejected: ${problems.join("; ")}. Fix exactly that.` },
      ],
    });
    const copy: OverlayCopy = { headline: String(out.headline ?? "").trim(), cta: String(out.cta ?? "").trim() };
    problems = overlayProblems(copy, inp.post, inp.neverSay);
    if (!problems.length) return copy;
  }
  console.warn("[brand-post] overlay copy rejected twice:", problems.join("; "));
  return null;
}

export interface RenderResult { base64: string; fontLoaded: boolean; logoUsed: boolean }

/** Composites the photo, headline, button and logo in the client's real font, on Vercel (Chromium). */
export async function renderBrandedPost(args: {
  photoUrl: string;
  logoUrl: string | null;
  width: number;
  height: number;
  businessName: string;
  dna: BrandDna;
  copy: OverlayCopy;
}): Promise<RenderResult> {
  const secret = Deno.env.get("BRAND_RENDER_SECRET");
  if (!secret) throw new Error("BRAND_RENDER_SECRET is not configured");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50_000);
  try {
    const res = await fetch(`${APP_URL}/api/render-branded-post`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", "x-internal-secret": secret },
      body: JSON.stringify({
        photoUrl: args.photoUrl,
        logoUrl: args.logoUrl,
        width: args.width,
        height: args.height,
        businessName: args.businessName,
        font: args.dna.font,
        ink: args.dna.ink,
        paper: args.dna.paper,
        ctaBg: args.dna.cta.bg,
        ctaText: args.dna.cta.text,
        headline: args.copy.headline,
        cta: args.copy.cta,
      }),
    });
    if (!res.ok) throw new Error(`render service returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    if (!j.image_base64) throw new Error("render service returned no image");
    return { base64: j.image_base64, fontLoaded: !!j.font_loaded, logoUsed: !!j.logo_used };
  } finally {
    clearTimeout(timer);
  }
}

/** "1536x1024" -> {width, height} */
export function parseSize(size: string): { width: number; height: number } {
  const [w, h] = size.split("x").map(Number);
  return { width: w || 1024, height: h || 1024 };
}
