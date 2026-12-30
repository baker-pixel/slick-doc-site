import { assertEquals, assert } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { learningLines, summariseLearnings, traitPerformance, type MetricRow } from "./performance.ts";

// ---- learning ----
const post = (platform: string, views: number, metadata: Record<string, string>): MetricRow => ({ platform, views, metadata });

Deno.test("results are compared with the platform's own normal, not across platforms", () => {
  // LinkedIn averages ~100, X ~5. A 'question' post that gets 5 on X is normal, not weak.
  const rows: MetricRow[] = [
    ...[100, 110, 90, 105, 95].map((v) => post("linkedin", v, { format: "how_to" })),
    ...[5, 5, 6, 4, 5].map((v) => post("twitter", v, { format: "question" })),
  ];
  const stats = traitPerformance(rows);
  const q = stats.find((s) => s.value === "question")!;
  const h = stats.find((s) => s.value === "how_to")!;
  assert(Math.abs(q.lift - 1) < 0.15, `question lift ${q.lift}`);
  assert(Math.abs(h.lift - 1) < 0.15, `how_to lift ${h.lift}`);
});

Deno.test("a trait that clearly beats the client's normal is reported as worked, a weak one as flat", () => {
  const rows: MetricRow[] = [
    ...Array(6).fill(0).map(() => post("linkedin", 400, { format: "myth_vs_reality", pillar: "Skills" })),
    ...Array(6).fill(0).map(() => post("linkedin", 20, { format: "scenario", pillar: "Stories" })),
    ...Array(6).fill(0).map(() => post("linkedin", 100, { format: "tip", pillar: "Skills" })),
  ];
  const l = summariseLearnings(traitPerformance(rows));
  assert(l.worked.some((s) => s.value === "myth_vs_reality"));
  assert(l.fellFlat.some((s) => s.value === "scenario"));
  const text = learningLines(l);
  assert(text.includes("WHAT HAS WORKED"));
  assert(text.includes('post shape "myth_vs_reality"'));
  assert(text.includes("WHAT HAS FALLEN FLAT"));
});

Deno.test("two lucky posts prove nothing", () => {
  const rows: MetricRow[] = [
    ...Array(8).fill(0).map(() => post("linkedin", 100, { format: "tip" })),
    post("linkedin", 900, { format: "hot_take" }),
    post("linkedin", 900, { format: "hot_take" }),
  ];
  const l = summariseLearnings(traitPerformance(rows));
  assertEquals(l.worked.length, 0); // under MIN_POSTS
});

Deno.test("with too little data there is nothing to say", () => {
  assertEquals(learningLines(summariseLearnings(traitPerformance([]))), "");
  assertEquals(learningLines(summariseLearnings(traitPerformance([post("linkedin", 50, { format: "tip" })]))), "");
});
