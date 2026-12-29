import { assert, assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { parseOnPage } from "./seoSignals.ts";
import { computeAiReadiness, scoreFactDensity } from "./aiReadiness.ts";
import { scoreConversion, scoreSearchAndTechnical } from "./scanScore.ts";
import { findContactUrl } from "./websiteAudit.ts";

const URL_ = "https://example.com/";
const page = (html: string, url = URL_) => ({ url, reachable: true, fetched_via: "plain" as const, status_code: 200, ...parseOnPage(html, url), performance: null });

Deno.test("meta description is found in either attribute order, apostrophes included", () => {
  assertEquals(parseOnPage(`<meta content="We're open" name="description"/>`, URL_).meta_description, "We're open");
  assertEquals(parseOnPage(`<meta name='description' content='Plain'>`, URL_).meta_description, "Plain");
  assertEquals(parseOnPage(`<meta property="og:description" content="x">`, URL_).meta_description, "");
});

Deno.test("an HTML shell served at /llms.txt and /robots.txt earns nothing", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(new Response(`<!DOCTYPE html><div id="root">${"x".repeat(80)}</div>`));
  try {
    const r = await computeAiReadiness("<p>hi</p>", URL_, parseOnPage("<p>hi</p>", URL_));
    assertEquals(r.llms_txt_score, 0);
  } finally {
    globalThis.fetch = real;
  }
});

Deno.test("facts past the first 1,500 characters are counted", () => {
  assert(scoreFactDensity(`${"word ".repeat(400)} Call 425-650-0533, from $99, open 9am to 5pm`) > 0);
});

Deno.test("a noindex secondary page is ignored, a noindex homepage is not", () => {
  const ok = "<title>A perfectly reasonable page title here</title><h1>x</h1>";
  const hidden = `<meta name="robots" content="noindex">`;
  const has = (pages: string[]) =>
    scoreSearchAndTechnical(pages.map((h, i) => page(h, `${URL_}${i || ""}`))).checks.some((c) => c.check_id === "noindex_page");
  assert(!has([ok, hidden]));
  assert(has([hidden, ok]));
});

Deno.test("a form and phone on the contact page count", () => {
  const found = scoreConversion("<p>Hello</p>", `<form><input></form><a href="tel:+14256500533">Call</a>`);
  assertEquals(found.signals.filter((s) => s.found).map((s) => s.points), [20, 15]);
});

Deno.test("contact page is preferred over a booking page", () => {
  assertEquals(findContactUrl([`${URL_}book`, `${URL_}contact/`]), `${URL_}contact/`);
  assertEquals(findContactUrl([`${URL_}about`]), null);
});
