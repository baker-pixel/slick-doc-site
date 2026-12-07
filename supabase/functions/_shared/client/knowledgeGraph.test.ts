import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { buildKnowledgeMap, matchWords, tokens } from "./knowledgeGraph.ts";

const NOW = Date.parse("2026-12-08T00:00:00Z");
const page = (url: string, title: string, text = "") => ({ url, title, page_type: "other", text });
const topic = (t: string, published = 1, last_at: string | null = "2026-12-01T00:00:00Z") => ({ topic: t, published, scheduled: 0, last_at });

Deno.test("tokens drop filler and generic words and stem lightly", () => {
  assertEquals(tokens("Safety timers and the Emergency alerts"), ["safety", "timer", "emergency", "alert"]);
  assertEquals(tokens("Our platform services features"), []);
  assertEquals(tokens("Psychometric testing").sort(), ["psychometric", "test"]);
});

Deno.test("a match needs all of one word, else half the words and at least two", () => {
  const hay = new Set(["safety", "timer", "travel"]);
  assertEquals(matchWords(["safety"], hay).ok, true);
  assertEquals(matchWords(["safety", "timer", "date", "pet"], hay).ok, true); // 2 of 4
  assertEquals(matchWords(["safety", "date", "pet"], hay).ok, false); // 1 of 3, need 2
  assertEquals(matchWords([], hay).ok, false);
});

Deno.test("a page covers a service by title or address, and only mentions it from its text", () => {
  const m = buildKnowledgeMap({
    now: NOW,
    services: ["Psychometric testing", "Consultant certification training"],
    pages: [page("https://x.com/assessments", "Psychometric Testing - X"), page("https://x.com/about", "About", "We offer consultant certification training for coaches"), page("https://x.com/team", "Team", "nothing relevant")],
    topics: [],
  });
  const [a, b] = m.services;
  assertEquals(a.pages.map((p) => p.url), ["https://x.com/assessments"]);
  assertEquals([b.pages.length, b.possible.length, b.mentions], [0, 0, 1]);
  assertEquals(m.gaps.services_without_page, ["Consultant certification training"]); // a mention in body text is not a page
  assertEquals(m.edges.filter((e) => e.kind === "mentions").map((e) => e.to), ["https://x.com/about"]);
  assertEquals(m.edges[0].matched.sort(), ["psychometric", "test"]); // every edge shows its words
});

Deno.test("topics are tied to services; unmatched topics and unposted services are reported", () => {
  const m = buildKnowledgeMap({
    now: NOW,
    services: ["Safety timers", "Pet information for emergencies"],
    pages: [],
    topics: [topic("using safety timers for outings", 3), topic("choosing a good coffee", 2)],
  });
  assertEquals(m.services[0].topics, 1);
  assertEquals(m.services[0].published, 3);
  assertEquals(m.gaps.services_never_posted, ["Pet information for emergencies"]);
  assertEquals(m.topics_unmatched, [{ topic: "choosing a good coffee", published: 2 }]);
});

Deno.test("a service not posted about for 90 days is flagged; recent and never-posted are not", () => {
  const m = buildKnowledgeMap({
    now: NOW,
    services: ["Safety timers", "Daily check-ins", "Pet profiles"],
    pages: [],
    topics: [topic("safety timers", 2, "2026-08-01T00:00:00Z"), topic("daily check-ins", 2, "2026-12-01T00:00:00Z")],
  });
  assertEquals(m.gaps.services_not_posted_since, ["Safety timers"]);
  assertEquals(m.gaps.services_never_posted, ["Pet profiles"]);
});

Deno.test("empty input is safe, and duplicate services are merged", () => {
  const m = buildKnowledgeMap({ services: [], pages: [], topics: [] });
  assertEquals(m.counts, { services: 0, pages: 0, topics: 0, edges: 0 });
  assertEquals(buildKnowledgeMap({ services: ["Safety timers", " safety  timers "], pages: [], topics: [] }).services.length, 1);
});

Deno.test("a title sharing some words is a possible match, not coverage, and is not reported as a gap", () => {
  const m = buildKnowledgeMap({ now: NOW, services: ["Behavioral assessment platform", "Pet profiles"], pages: [page("https://x.com/assessments", "Assessments - X")], topics: [] });
  const s = m.services[0];
  assertEquals([s.pages.length, s.possible.length], [0, 1]);
  assertEquals(s.possible[0].matched, ["assessment"]);
  assertEquals(m.gaps.services_without_page, ["Pet profiles"]); // only the service nothing resembles
});

Deno.test("app and admin pages never count as coverage", () => {
  const m = buildKnowledgeMap({ now: NOW, services: ["Partnership organization"], pages: [page("https://x.com/admin/partnerships", "Admin Partnerships | X"), page("https://x.com/login", "Log in")], topics: [] });
  assertEquals([m.services[0].pages.length, m.services[0].possible.length], [0, 0]);
});

Deno.test("a site with identical titles or no text is flagged thin so its gaps are not trusted", () => {
  const same = Array.from({ length: 5 }, () => page("https://x.com/", "Hey Girl Hey", "x".repeat(2000)));
  assertEquals(buildKnowledgeMap({ services: ["a service"], pages: same, topics: [] }).thin_site, true);
  const empty = [page("https://x.com/a", "A", ""), page("https://x.com/b", "B", "")];
  assertEquals(buildKnowledgeMap({ services: [], pages: empty, topics: [] }).thin_site, true);
  const real = [page("https://x.com/a", "A", "y".repeat(900)), page("https://x.com/b", "B", "y".repeat(900))];
  assertEquals(buildKnowledgeMap({ services: [], pages: real, topics: [] }).thin_site, false);
  assertEquals(buildKnowledgeMap({ services: [], pages: [], topics: [] }).thin_site, false);
});
