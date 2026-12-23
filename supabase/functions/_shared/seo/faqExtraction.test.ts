import { assertEquals } from "jsr:@std/assert@1";
import { extractQaPairs, faqEligibleUrl } from "./seoSignals.ts";

Deno.test("archive, author and paged listing pages are not FAQ-eligible", () => {
  for (const p of [
    "category/starting-consulting-business/",
    "tag/marketing/",
    "author/jay-niblick/page/3/",
    "category/blog/page/2/",
    "2018/03/",
  ]) assertEquals(faqEligibleUrl(`https://example.com/${p}`), false, p);
});

Deno.test("consent / legal pages are not FAQ-eligible", () => {
  for (const p of ["research-study-compliance-form/", "privacy-policy/", "terms/", "cookie-policy/"]) {
    assertEquals(faqEligibleUrl(`https://example.com/${p}`), false, p);
  }
});

Deno.test("ordinary content pages stay eligible", () => {
  for (const p of ["", "faq/", "pricing/", "top-blogging-tips-for-consultants/", "about/"]) {
    assertEquals(faqEligibleUrl(`https://example.com/${p}`), true, p);
  }
});

Deno.test("an excerpt that opens with a post byline is not an answer", () => {
  const html = `
    <h2>What Should You Call Your Business?</h2>
    <p>by Jay Niblick | Mar 22, 2018 | Blog , Starting Your Consulting Business It all starts with a name.
    Not to argue with Shakespeare, but the name you choose will determine how it smells.</p>
    <h2>How long does onboarding take?</h2>
    <p>Most clients are fully set up within two weeks, including account access and the first content cycle.</p>`;
  const pairs = extractQaPairs(html);
  assertEquals(pairs.length, 1);
  assertEquals(pairs[0].question, "How long does onboarding take?");
});

Deno.test("a real question with a real answer is still extracted", () => {
  const html = `<h3>Do you work with small businesses?</h3>
    <p>Yes. Most of our clients are small and mid-sized businesses looking for steady, done-for-you marketing.</p>`;
  assertEquals(extractQaPairs(html).length, 1);
});
