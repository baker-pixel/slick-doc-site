import type { VercelRequest, VercelResponse } from "@vercel/node";
import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";

export const config = { maxDuration: 60 };

// Composites a generated photo with the client's real brand: headline and button in the font from their
// website (loaded as a real web font, so the letterforms are exact), their colours and their logo.
// The image model never draws any text; this is the only place words reach the picture.
// Called by the brand-post-images edge function, which owns all content decisions.

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const HEX = /^#[0-9a-f]{6}$/i;
const FONT_OK = /^[A-Za-z0-9][A-Za-z0-9 -]{1,38}$/;

/** Only our own storage may be fetched: this endpoint must not become a way to make Chromium load arbitrary URLs. */
function isOwnStorageUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname.endsWith(".supabase.co") && u.pathname.startsWith("/storage/v1/");
  } catch {
    return false;
  }
}

async function launchBrowser(width: number, height: number) {
  const viewport = { width, height, deviceScaleFactor: 1 };
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true, defaultViewport: viewport });
  }
  const localPath = process.env.PUPPETEER_EXECUTABLE_PATH;
  if (!localPath) throw new Error("Set PUPPETEER_EXECUTABLE_PATH to a local Chrome/Chromium binary for local dev.");
  return puppeteer.launch({ executablePath: localPath, headless: true, defaultViewport: viewport });
}

interface Body {
  photoUrl: string; logoUrl: string | null; width: number; height: number; businessName: string;
  font: string | null; ink: string; paper: string; ctaBg: string; ctaText: string; headline: string; cta: string;
}

function headlineScale(headline: string, landscape: boolean): number {
  const n = headline.trim().length;
  const base = n <= 22 ? 0.088 : n <= 38 ? 0.072 : 0.06;
  return landscape ? base * 0.62 : base;
}

export function buildHtml(b: Body): string {
  const { width: W, height: H } = b;
  const landscape = W > H;
  const family = b.font ? `"${b.font}", ` : "";
  const fallback = b.font && /serif/i.test(b.font) && !/sans/i.test(b.font) ? "Georgia, serif" : "system-ui, sans-serif";
  const fontLink = b.font
    ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(b.font).replace(/%20/g, "+")}:wght@400;700&display=block">`
    : "";
  const hs = Math.round(W * headlineScale(b.headline, landscape));
  const ctaSize = Math.round(W * (landscape ? 0.022 : 0.04));
  const footerH = Math.round(H * (landscape ? 0.09 : 0.07));
  const pad = Math.round(W * 0.08);
  const rgba = (hex: string, a: number) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return `rgba(${r},${g},${bl},${a})`;
  };
  const logo = b.logoUrl
    ? `<img id="logo" src="${esc(b.logoUrl)}" style="height:${Math.round(footerH * 0.6)}px;width:auto;max-width:${Math.round(W * 0.4)}px;object-fit:contain">`
    : "";
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${fontLink}<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:${b.ink}}
body{position:relative;font-family:${family}${fallback}}
.photo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.top{position:absolute;left:0;right:0;top:0;height:${landscape ? 62 : 50}%;background:linear-gradient(to bottom,${rgba(b.ink, 0.82)},${rgba(b.ink, 0.45)} 55%,${rgba(b.ink, 0)})}
.bottom{position:absolute;left:0;right:0;bottom:0;height:36%;background:linear-gradient(to top,${rgba(b.ink, 0.72)},${rgba(b.ink, 0)})}
h1{position:absolute;left:${pad}px;right:${pad}px;top:${Math.round(H * (landscape ? 0.09 : 0.06))}px;text-align:center;color:${b.paper};font-weight:700;font-size:${hs}px;line-height:1.1;letter-spacing:-0.01em;text-wrap:balance;text-shadow:0 2px 22px ${rgba(b.ink, 0.35)}}
.cta{position:absolute;left:50%;transform:translateX(-50%);bottom:${footerH + Math.round(H * (landscape ? 0.06 : 0.05))}px;background:${b.ctaBg};color:${b.ctaText};font-weight:700;font-size:${ctaSize}px;padding:${Math.round(ctaSize * 0.7)}px ${Math.round(ctaSize * 1.9)}px;border-radius:999px;white-space:nowrap;box-shadow:0 6px 28px ${rgba(b.ink, 0.35)}}
.footer{position:absolute;left:0;right:0;bottom:0;height:${footerH}px;background:${b.ink};display:flex;align-items:center;justify-content:center}
.name{color:${b.paper};font-weight:700;font-size:${Math.round(footerH * 0.38)}px;letter-spacing:0.02em}
</style></head><body>
<img class="photo" id="photo" src="${esc(b.photoUrl)}">
<div class="top"></div><div class="bottom"></div>
<h1>${esc(b.headline)}</h1>
${b.cta ? `<div class="cta">${esc(b.cta)}</div>` : ""}
<div class="footer">${logo}<span class="name" id="name" style="display:${b.logoUrl ? "none" : "block"}">${esc(b.businessName)}</span></div>
</body></html>`;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return void res.status(405).json({ error: "Method not allowed" });
  const expected = process.env.BRAND_RENDER_SECRET;
  if (!expected || req.headers["x-internal-secret"] !== expected) return void res.status(401).json({ error: "Unauthorized" });

  const b = req.body as Body;
  const bad = (m: string) => res.status(400).json({ error: m });
  if (!b || !isOwnStorageUrl(b.photoUrl)) return void bad("photoUrl must be a storage URL");
  if (b.logoUrl && !isOwnStorageUrl(b.logoUrl)) return void bad("logoUrl must be a storage URL");
  if (![b.ink, b.paper, b.ctaBg, b.ctaText].every((c) => typeof c === "string" && HEX.test(c))) return void bad("colours must be #rrggbb");
  if (b.font && !FONT_OK.test(b.font)) return void bad("invalid font name");
  if (!Number.isInteger(b.width) || !Number.isInteger(b.height) || b.width < 400 || b.height < 400 || b.width > 2048 || b.height > 2048) return void bad("bad size");
  if (typeof b.headline !== "string" || !b.headline.trim() || b.headline.length > 120) return void bad("bad headline");
  if (typeof b.cta !== "string" || b.cta.length > 40) return void bad("bad cta");
  if (typeof b.businessName !== "string" || b.businessName.length > 80) return void bad("bad business name");

  let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
  try {
    browser = await launchBrowser(b.width, b.height);
    const page = await browser.newPage();
    await page.setContent(buildHtml(b), { waitUntil: "load", timeout: 30_000 });
    await page.evaluate(() => (document as Document).fonts.ready);

    const probe = await page.evaluate((font: string | null) => {
      const photo = document.getElementById("photo") as HTMLImageElement;
      const logo = document.getElementById("logo") as HTMLImageElement | null;
      // A logo that did not load, or is a tiny favicon, looks worse than the business name set in the brand font.
      const logoOk = !!logo && logo.complete && logo.naturalWidth >= 160;
      if (logo && !logoOk) { logo.style.display = "none"; (document.getElementById("name") as HTMLElement).style.display = "block"; }
      if (logo && logoOk) (document.getElementById("name") as HTMLElement).style.display = "none";
      return {
        photoOk: photo.complete && photo.naturalWidth > 0,
        // check() answers true for a family nobody declared, so ask for a face that really loaded.
        fontLoaded: font ? [...document.fonts].some((f) => f.family.replace(/["']/g, "") === font && f.status === "loaded") : false,
        logoUsed: logoOk,
      };
    }, b.font);
    if (!probe.photoOk) throw new Error("photo did not load");

    const shot = await page.screenshot({ type: "jpeg", quality: 92 });
    res.status(200).json({
      image_base64: Buffer.from(shot).toString("base64"),
      font_loaded: probe.fontLoaded,
      logo_used: probe.logoUsed,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("render-branded-post failed:", msg);
    res.status(500).json({ error: msg });
  } finally {
    await browser?.close().catch(() => {});
  }
}
