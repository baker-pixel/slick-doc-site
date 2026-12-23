import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { buildLlmsTxt, MAX_LLMS_PAGES, selectLlmsPages } from "./llmsTxt.ts";

const p = (title: string, url: string) => ({ title, url });

Deno.test("drops archives, authors, paging, thank-you and query-string variants", () => {
  const out = selectLlmsPages([
    p("Home - Innermetrix", "https://innermetrix.com/"),
    p("March 2019 - Innermetrix", "https://innermetrix.com/2019/03/"),
    p("January 2015 - Innermetrix", "https://innermetrix.com/2015/01/"),
    p("Blog Archives - Innermetrix", "https://innermetrix.com/category/blog/"),
    p("Blog Archives - Page 2 of 3 - Innermetrix", "https://innermetrix.com/category/blog/page/2/"),
    p("Jay Niblick, Author at Innermetrix", "https://innermetrix.com/author/jay-niblick/"),
    p("Thank You - Innermetrix", "https://innermetrix.com/thank-you/"),
    p("Research Study Thank You - Innermetrix", "https://innermetrix.com/research-study-thank-you/"),
    p("Research Study Compliance Form - Innermetrix", "https://innermetrix.com/research-study-compliance-form/"),
    p("Blog - Innermetrix", "https://innermetrix.com/blog/"),
    p("Blog - Innermetrix", "https://innermetrix.com/blog/?et_blog"),
    p("Values Index - Innermetrix", "https://innermetrix.com/values-index/"),
  ], "Innermetrix");
  assertEquals(out.map((x) => x.url), [
    "https://innermetrix.com/",
    "https://innermetrix.com/blog/",
    "https://innermetrix.com/values-index/",
  ]);
});

Deno.test("strips the site-name suffix from titles", () => {
  const out = selectLlmsPages([p("Platform - Innermetrix", "https://innermetrix.com/platform/")], "Innermetrix");
  assertEquals(out[0].title, "Platform");
  // A title that is only the site name is left intact.
  assertEquals(selectLlmsPages([p("Innermetrix", "https://innermetrix.com/")], "Innermetrix")[0].title, "Innermetrix");
});

Deno.test("homepage first, shallow pages before deep ones, duplicates removed", () => {
  const out = selectLlmsPages([
    p("Deep article", "https://x.com/blog/2020-guide/part-one/"),
    p("About", "https://x.com/about/"),
    p("About", "https://x.com/about"),
    p("Home", "https://x.com/"),
    p("Pricing", "https://x.com/pricing/"),
  ]);
  assertEquals(out.map((x) => x.title), ["Home", "About", "Pricing", "Deep article"]);
});

Deno.test("caps the list", () => {
  const many = Array.from({ length: 80 }, (_, i) => p(`Page ${i}`, `https://x.com/p${i}/`));
  assertEquals(selectLlmsPages(many).length, MAX_LLMS_PAGES);
});

Deno.test("ignores non-http and unparsable urls", () => {
  assertEquals(selectLlmsPages([p("Mail", "mailto:a@b.com"), p("Bad", "not a url")]), []);
});

Deno.test("buildLlmsTxt keeps the description and only lists selected pages", () => {
  const txt = buildLlmsTxt({
    name: "Innermetrix",
    url: "https://innermetrix.com",
    description: "Behavioral assessments.",
    pages: [p("Home - Innermetrix", "https://innermetrix.com/"), p("March 2019 - Innermetrix", "https://innermetrix.com/2019/03/")],
  });
  assertEquals(txt, "# Innermetrix\n\n> Behavioral assessments.\n\n## Pages\n\n- [Home](https://innermetrix.com/)\n");
});

Deno.test("no pages -> header and description only", () => {
  assertEquals(buildLlmsTxt({ name: "A", url: "https://a.com", pages: [] }), "# A\n\n> A -- https://a.com\n");
});
