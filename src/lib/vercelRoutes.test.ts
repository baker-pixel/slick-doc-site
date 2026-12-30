import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { pages } from "../apps/marketingPages";

// Unknown URLs must 404, so vercel.json lists every app route. A route missing there would
// work on in-app navigation but 404 on reload or from an email link.
const config = JSON.parse(readFileSync("vercel.json", "utf8"));
const rewrites: RegExp[] = config.rewrites
  .filter((r: { has?: unknown }) => !r.has)
  .map((r: { source: string }) => new RegExp(`^${r.source.replace("{/}?", "/?")}$`));
// "/" is index.html itself, so it needs no rewrite.
const matches = (path: string) => path === "/" || rewrites.some((re) => re.test(path));

describe("vercel.json rewrites", () => {
  it("uses no syntax Vercel rejects", () => {
    // "(a|b)/?" passes as a JS regex but fails the deploy; write an optional slash as "{/}?".
    for (const { source } of config.rewrites) expect(source).not.toContain("/?");
  });

  it("covers every app route", () => {
    for (const app of ["MarketingApp", "ClientApp", "AdminApp"]) {
      const source = readFileSync(`src/apps/${app}.tsx`, "utf8");
      for (const [, route] of source.matchAll(/path="([^"*]+)"/g)) {
        expect(matches(route.replace(/:\w+/g, "abc")), route).toBe(true);
      }
    }
  });

  it("lets unknown URLs 404", () => {
    expect(matches("/nope-xyz")).toBe(false);
    expect(matches("/pricing/nope")).toBe(false);
  });
});

describe("prerendered pages", () => {
  it("are all routed and listed in the sitemap", () => {
    const sitemap = readFileSync("public/sitemap.xml", "utf8");
    for (const path of Object.keys(pages)) {
      expect(matches(path), path).toBe(true);
      expect(sitemap, path).toContain(`<loc>https://www.orangedoormarketing.com${path}</loc>`);
    }
  });
});
