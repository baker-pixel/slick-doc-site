// A client's brand DNA, read from the confirmed brand_assets rows (website scan + the
// client's own confirmations). Pure: no I/O. Everything the branded post image needs
// that must be EXACT (colours, font, logo) comes from here, never from the image model.

export interface BrandRow {
  asset_type: string;
  name: string;
  file_path?: string | null;
  file_url?: string | null;
  is_primary?: boolean | null;
  confirmed?: boolean | null;
  metadata?: Record<string, unknown> | null;
}

export interface BrandDna {
  /** Colours as #rrggbb, primary first. */
  colours: string[];
  /** Dark colour used for text-scrims and the footer band. */
  ink: string;
  /** Light colour used for headline text. */
  paper: string;
  /** Call-to-action fill, with a text colour that passes contrast on it. */
  cta: { bg: string; text: string };
  /** Web font family from the website, or null. */
  font: string | null;
  /** Storage path (brand-assets bucket) of the logo file, or null. */
  logoPath: string | null;
  tagline: string | null;
  ctaStyle: string | null;
  tone: string[];
  /** Enough to brand a post: at least one real colour. */
  ready: boolean;
}

const HEX = /^#[0-9a-f]{6}$/i;
const FONT_OK = /^[A-Za-z0-9][A-Za-z0-9 -]{1,38}$/;

export function normaliseHex(v: unknown): string | null {
  if (typeof v !== "string") return null;
  let s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(s)) s = "#" + s.slice(1).split("").map((c) => c + c).join("");
  return HEX.test(s) ? s : null;
}

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function hsl(hex: string): { h: number; s: number; l: number } {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s, l };
}

/** A plain colour name the image model understands better than a hex code. */
export function hexName(hex: string): string {
  const { h, s, l } = hsl(hex);
  if (l < 0.1) return "near-black";
  if (l > 0.93) return "off-white";
  if (s < 0.12) return l > 0.9 ? "off-white" : l > 0.6 ? "light grey" : l > 0.3 ? "mid grey" : "charcoal";
  const base = h < 15 || h >= 345 ? "red" : h < 40 ? "orange" : h < 65 ? "yellow" : h < 160 ? "green" : h < 195 ? "teal" : h < 255 ? "blue" : h < 290 ? "purple" : "pink";
  const named = base === "blue" && l < 0.3 ? "navy" : base;
  return l < 0.28 ? `deep ${named}` : l > 0.8 ? `pale ${named}` : named;
}

function pickText(bg: string, ink: string, paper: string): string {
  return contrast(bg, paper) >= contrast(bg, ink) ? paper : ink;
}

const val = (r: BrandRow): string | null => {
  const m = r.metadata ?? {};
  const v = m.value;
  return typeof v === "string" && v.trim() ? v.trim() : null;
};

export function buildBrandDna(rows: BrandRow[]): BrandDna {
  // Only what a person (or the scan, then confirmed) has signed off on is brand.
  const ok = rows.filter((r) => r.confirmed === true);
  const ordered = [...ok].sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary));

  const colours: string[] = [];
  for (const r of ordered.filter((r) => r.asset_type === "color")) {
    const hex = normaliseHex((r.metadata ?? {}).hex) ?? normaliseHex(r.name);
    if (hex && !colours.includes(hex)) colours.push(hex);
  }

  const dark = colours.filter((c) => luminance(c) < 0.25).sort((a, b) => luminance(a) - luminance(b))[0];
  const light = colours.filter((c) => luminance(c) > 0.75).sort((a, b) => luminance(b) - luminance(a))[0];
  const ink = dark ?? "#151515";
  const paper = light ?? "#ffffff";

  // The most saturated colour that is neither near-black nor near-white is the accent.
  const accent = colours
    .filter((c) => { const { s, l } = hsl(c); return s >= 0.25 && l > 0.1 && l < 0.88; })
    .sort((a, b) => hsl(b).s - hsl(a).s)[0];
  const cta = accent && accent !== ink
    ? { bg: accent, text: pickText(accent, ink, paper) }
    // A brand with only an ink colour: a paper button with ink text reads on the dark scrim.
    : { bg: paper, text: ink };

  const fontRow = ordered.find((r) => r.asset_type === "font" && FONT_OK.test(r.name.trim()));
  const logoRow = ordered.find((r) => r.asset_type === "logo" && !!r.file_path);
  const voice = (sub: string) => val(ordered.find((r) => r.asset_type === "brand_voice" && (r.metadata ?? {}).sub_type === sub) ?? ({} as BrandRow));
  const toneRow = ordered.find((r) => r.asset_type === "brand_voice" && (r.metadata ?? {}).sub_type === "tone_descriptors");
  const toneVal = toneRow?.metadata?.value;

  return {
    colours,
    ink,
    paper,
    cta,
    font: fontRow ? fontRow.name.trim() : null,
    logoPath: logoRow?.file_path ?? null,
    tagline: voice("tagline"),
    ctaStyle: voice("cta_style"),
    tone: Array.isArray(toneVal) ? toneVal.filter((t): t is string => typeof t === "string").slice(0, 5) : [],
    ready: colours.length > 0,
  };
}

/** Colour names for the photo prompt (the model reads "deep navy" better than "#182838"). */
export function promptColours(dna: BrandDna): string[] {
  return [...new Set(dna.colours.map(hexName))].slice(0, 3);
}

// ---------- overlay copy ----------

export interface OverlayCopy { headline: string; cta: string }

// Slogan verbs and filler that make every brand's headline read the same.
const HYPE = ["transform", "transforming", "unlock", "unleash", "elevate", "empower", "revolutionize", "supercharge", "reimagine", "reimagined", "discover", "potential", "journey", "game-changing"];
// Words that promise an offer; allowed on the button only when the post itself says them.
const OFFER = ["free", "trial", "discount", "sale", "off", "guarantee", "guaranteed"];

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

/**
 * Checks the headline and button text the model proposed. Returns the reasons it is
 * unusable (empty = fine). Overlay text is the one place a client's feed shows words in
 * the brand font, so it must be short, claim nothing the post doesn't, and respect
 * the client's never-say list.
 */
export function overlayProblems(copy: OverlayCopy, post: { title?: string | null; content?: string | null }, neverSay: string[] = []): string[] {
  const out: string[] = [];
  const h = copy.headline.trim();
  const hw = words(h).length;
  if (hw < 2 || hw > 9) out.push(`headline is ${hw} words (needs 2 to 9)`);
  if (h.length > 64) out.push("headline is over 64 characters");
  if (/[—–]|["“”]/.test(h)) out.push("headline has a dash or quote mark");
  const source = `${post.title ?? ""} ${post.content ?? ""}`;
  for (const n of h.match(/\d[\d,.%]*/g) ?? []) {
    if (!source.includes(n)) out.push(`headline states a number (${n}) the post does not`);
  }
  const lower = h.toLowerCase();
  for (const rule of neverSay) {
    const r = rule.toLowerCase().replace(/^(never say|never|do not|don't|dont|avoid|stop)\s*:?\s*/i, "").trim();
    if (r && words(r).length <= 4 && lower.includes(r)) out.push(`headline contains "${r}" from the never-say list`);
  }
  const c = copy.cta.trim();
  if (c && (words(c).length > 4 || c.length > 28)) out.push("button text is longer than 4 words");

  // Slogan verbs say nothing about the post, and an offer word is a claim the post has to make first.
  for (const w of HYPE) if (new RegExp(`\\b${w}\\b`, "i").test(`${h} ${c}`)) out.push(`uses the hype word "${w}"`);
  const postText = source.toLowerCase();
  for (const w of OFFER) {
    if (new RegExp(`\\b${w}\\b`, "i").test(c) && !new RegExp(`\\b${w}\\b`).test(postText)) out.push(`button promises "${w}" but the post does not`);
  }
  return out;
}

/** Headline font size as a share of image width: short lines run larger. */
export function headlineScale(headline: string, landscape: boolean): number {
  const n = headline.trim().length;
  const base = n <= 22 ? 0.088 : n <= 38 ? 0.072 : 0.06;
  return landscape ? base * 0.62 : base;
}
