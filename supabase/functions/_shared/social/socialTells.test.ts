import { assert, assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { copyViolations, socialTellViolations } from "./postVariety.ts";

const ctx = { businessName: "Vienna Coffee", platform: "linkedin" };

Deno.test("social tells: dashes, engagement bait, vulnerability", () => {
  assert(socialTellViolations("We roast daily — fresh every morning.").some((v) => v.includes("dashes")));
  assert(socialTellViolations("Cold brew season is here. Agree?").some((v) => v.includes("engagement bait")));
  assert(socialTellViolations("Roasting is slow work. Let that sink in.").some((v) => v.includes("engagement bait")));
  assert(socialTellViolations("To be honest, we almost closed in 2020.").some((v) => v.includes("confession")));
});

Deno.test("social tells: broetry needs five short prose lines; a short list does not count", () => {
  const broetry = ["We roast.", "Every day.", "By hand.", "In small batches.", "For you.", "Come in."].join("\n");
  assert(socialTellViolations(broetry).some((v) => v.includes("broetry")));
  const withList = "Three ways to taste the difference at Vienna Coffee:\n- Try the single origin\n- Ask for a pour over\n- Join a Saturday class\nStop in this week.";
  assertEquals(socialTellViolations(withList), []);
  const paragraphs = "We roast small batches every morning in Maryville, so the beans reach you within days of roasting.\n\nA Saturday class shows how grind size changes a cup. Book one this month.";
  assertEquals(socialTellViolations(paragraphs), []);
});

Deno.test("social tells: emoji bullets need three lines", () => {
  assert(socialTellViolations("✅ Fresh roast\n✅ Local beans\n✅ Classes weekly").some((v) => v.includes("emoji")));
  assertEquals(socialTellViolations("☕ Fresh roast today.\nBook a class this week."), []);
});

Deno.test("copyViolations surfaces shared AI tells with a rewrite instruction", () => {
  const v = copyViolations("It's not about coffee, it's about community. Visit Vienna Coffee this week.", ctx);
  assert(v.some((x) => x.includes("contrast reveal") && x.includes("state the point directly")));
});

Deno.test("copyViolations passes a plain on-brand post", () => {
  const post = "Vienna Coffee roasts small batches every morning in Maryville, so the beans reach you within days. Which origin should we feature on Saturday?\n\n#coffee #maryville";
  assertEquals(copyViolations(post, ctx), []);
});
