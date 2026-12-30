import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEvidence, topPriorities } from "./reportEvidence.ts";

const m = {
  pages_checked: 3,
  checks: [
    { check_id: "missing_open_graph", title: "Missing Open Graph tags", severity: "warning", pages: 3 },
    { check_id: "missing_title", title: "Missing page title", severity: "critical", pages: 1, plain: "No title." },
  ],
  conversion_signals: [
    { label: "A contact or lead form", found: false, max: 20 },
    { label: "A clear offer or pricing", found: true, max: 15 },
  ],
};

Deno.test("priorities put critical problems first, then the biggest impact", () => {
  assertEquals(topPriorities(m).map((p) => p.title), [
    "Give every page a clear title", "Add a short contact form", "Make shared links show a title and image",
  ]);
  assertEquals(buildEvidence(m)?.items.length, 3);
});

Deno.test("a scan without measurements shows no evidence rather than an empty claim", () => {
  assertEquals(buildEvidence(undefined), undefined);
  assertEquals(topPriorities(undefined), []);
});
