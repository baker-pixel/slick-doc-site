// Runs after `vite build`: writes real HTML for each public page, plus llms.txt.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";

const SITE = "https://www.orangedoormarketing.com";

await build({
  logLevel: "warn",
  ssr: { noExternal: true },
  build: { ssr: "src/prerender.tsx", outDir: "dist-ssr", rollupOptions: { output: { manualChunks: undefined } } },
});
const { render, routes, homeFaqs, pricingData, BOOKING_URL } = await import(
  pathToFileURL(path.resolve("dist-ssr/prerender.js"))
);

const shell = readFileSync("dist/index.html", "utf8");
// Every app route that isn't prerendered (portal, admin, reports) is served this empty shell.
writeFileSync("dist/app.html", shell);

const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const tag = (html, pattern, value) => {
  if (!pattern.test(html)) throw new Error(`prerender: index.html is missing ${pattern}`);
  return html.replace(pattern, (_, open, close) => open + esc(value) + close);
};

const plans = [
  ["foundation", "SYSTEM Foundation"],
  ["growth", "SYSTEM Growth"],
  ["transformation", "SYSTEM Transformation"],
];
const catalog = {
  "@context": "https://schema.org",
  "@type": "Service",
  name: "Done-for-you digital marketing",
  provider: { "@id": `${SITE}/#business` },
  areaServed: "East Tennessee",
  offers: plans.map(([id, name]) => ({
    "@type": "Offer",
    name,
    url: `${SITE}/pricing/${id}`,
    priceSpecification: {
      "@type": "UnitPriceSpecification",
      price: pricingData[id].price,
      priceCurrency: "USD",
      unitText: "MONTH",
    },
  })),
};

// "/" goes last: it overwrites the dist/index.html that the other pages are built from.
for (const route of [...routes].sort((a, b) => b.length - a.length)) {
  const { html, seo } = await render(route);
  if (!seo) throw new Error(`prerender: ${route} does not call useSeo`);
  const url = route === "/" ? `${SITE}/` : SITE + route;
  let page = shell;
  page = tag(page, /(<title>)[^<]*(<\/title>)/, seo.title);
  for (const key of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    page = tag(page, new RegExp(`(<meta ${key} content=")[^"]*(")`), seo.description);
  }
  for (const key of ['property="og:title"', 'name="twitter:title"']) {
    page = tag(page, new RegExp(`(<meta ${key} content=")[^"]*(")`), seo.title);
  }
  page = tag(page, /(<meta property="og:url" content=")[^"]*(")/, url);
  page = tag(page, /(<link rel="canonical" href=")[^"]*(")/, url);
  if (route === "/" || route === "/pricing") {
    page = page.replace("</head>", () => `<script type="application/ld+json">${JSON.stringify(catalog)}</script>\n</head>`);
  }
  // Entrance animations start hidden; show the text even before (or without) JavaScript.
  const visible = html.replace(/opacity:0(;|(?="))/g, "");
  // The client. and admin. hosts serve this same "/" file, so drop the marketing content there.
  const guard = `<script>if(/^(admin|client)\\./.test(location.hostname))document.getElementById("root").textContent=""</script>`;
  page = page
    .replace(/\s*<noscript>[\s\S]*?<\/noscript>/, "")
    .replace('<div id="root"></div>', () => `<div id="root">${visible}</div>${route === "/" ? guard : ""}`);
  const dir = path.join("dist", route);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "index.html"), page);
}

writeFileSync(
  "dist/llms.txt",
  `# Orange Door Marketing

> Done-for-you digital marketing for small businesses in East Tennessee, delivered through a 6-Step SYSTEM.

## Services
The 6-Step SYSTEM: Search & Visibility, Yield Optimization, Sequence & Nurture, Transaction Activation, Engagement & Retention, Metrics & Improvement.
Details: ${SITE}/system

## Service area
East Tennessee, including Knoxville, Maryville, Oak Ridge and Sevierville.
${routes.filter((r) => r.startsWith("/digital-marketing-")).map((r) => `- ${SITE}${r}`).join("\n")}

## Plans and prices (USD per month)
All plans include a 12-month commitment with $0 upfront cost.
${plans.map(([id, name]) => `- [${name}](${SITE}/pricing/${id}): $${pricingData[id].price}`).join("\n")}

## Common questions
${homeFaqs.map((f) => `### ${f.question}\n${f.answer}`).join("\n\n")}

## Contact
- Free Gap Analysis: ${SITE}/quick-analysis
- Book a call: ${BOOKING_URL}
- Email: hello@orangedoormarketing.com
`,
);
rmSync("dist-ssr", { recursive: true, force: true });
console.log(`prerendered ${routes.length} pages + llms.txt`);
