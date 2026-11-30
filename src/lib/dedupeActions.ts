// The quick report's action list joins the AI's "quick wins" with its week-by-week plan, and the plan
// restates the same fixes in other words ("Add Alt Text to Images" and "Add alt text to all images
// missing descriptions"). This keeps the first of each. Pure and import-free so it can be tested alone.

const STOP = new Set([
  "add", "ensure", "improve", "the", "and", "for", "with", "all", "any", "your", "that", "this", "from", "into", "have", "has",
  "are", "was", "site", "wide", "pages", "page", "across", "homepage", "more", "make", "use", "using", "each", "every",
]);

const words = (s: string): Set<string> =>
  new Set(s.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 2 && !STOP.has(w)));

/** The same fix, said twice: at least half of the shorter item's meaningful words appear in the other. */
export function sameFix(a: string, b: string): boolean {
  const A = words(a), B = words(b);
  if (A.size === 0 || B.size === 0) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.min(A.size, B.size) >= 0.5;
}

/** Keeps the first of each repeated fix, in order. */
export function dedupeActions<T extends { title: string }>(items: T[]): T[] {
  const kept: T[] = [];
  for (const it of items) if (!kept.some((k) => sameFix(k.title, it.title))) kept.push(it);
  return kept;
}
