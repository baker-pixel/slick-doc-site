// Phrasing that reads as machine-written, shared by every writer that has a lint
// (cold outreach, social posts). One list, so a rule fixed once is fixed everywhere.
//
// Source: marketingskills `emails`, `social` and `copywriting` skills, "No AI Tells". Each pattern
// is narrow on purpose: a false positive costs a rewrite call and nudges good copy toward worse copy.
// Channel-specific tells (email openers, social engagement bait) stay with their channel.

export interface Tell { re: RegExp; label: string }

export const AI_TELLS: Tell[] = [
  // "It's not X, it's Y." State Y directly, with the reason.
  { re: /\b(?:it|this|that)(?:'s|’s|\s+is)\s+not\s+[^.?!]{1,60}[,;]\s*(?:it|this|that)(?:'s|’s|\s+is)\b/i, label: "contrast reveal ('it's not X, it's Y')" },
  { re: /\bnot\s+because\b[^.?!]{1,80}[.]\s*because\b/i, label: "contrast reveal ('not because X. Because Y')" },
  // "No X, no Y, no Z." One plain absence ("No card required") is fine.
  { re: /\bno\s+[a-z-]+(?:\s+[a-z-]+)?,\s+no\s+[a-z-]+/i, label: "negation list ('no X, no Y')" },
  // "The result? 3x faster." / "The best part: it learns."
  { re: /\bthe\s+(?:result|catch|kicker|secret|truth|reality)\?/i, label: "self-answered question" },
  { re: /\bthe\s+(?:best\s+part|result|catch|kicker)\s*:/i, label: "colon reveal" },
  { re: /\b(?:say\s+goodbye\s+to|here(?:'|’)?s\s+the\s+thing|take\s+(?:it|\w+)\s+to\s+the\s+next\s+level|next\s+level)\b/i, label: "stock phrase" },
];

/** Labels of every shared AI tell found in `text` (deduplicated, empty = clean). */
export function aiTellViolations(text: string): string[] {
  return [...new Set(AI_TELLS.filter(({ re }) => re.test(text)).map(({ label }) => label))];
}

// Email-only tells: stock openers, sign-off filler and subject-line bait. Shared by cold
// outreach and the admin template generator.
export const EMAIL_TELLS: Tell[] = [
  { re: /\bgreat\s+news\b/i, label: "stock phrase" },
  { re: /\bjust\s+(?:checking\s+in|following\s+up|touching\s+base|circling\s+back)\b/i, label: "stock opener ('just checking in')" },
  { re: /\b(?:feel\s+free\s+to\s+(?:reach|contact|ask)|don'?t\s+hesitate\s+to)\b/i, label: "sign-off filler" },
  { re: /\bi\s+hope\s+(?:this|you)[^.]{0,40}(?:finds?|well)\b/i, label: "stock opener ('I hope this finds you well')" },
  { re: /\byou\s+won(?:'|\u2019)?t\s+believe\b/i, label: "subject-line bait" },
];

/** Shared plus email-only AI tells found in `text`. */
export function emailTellViolations(text: string): string[] {
  const all = [...AI_TELLS, ...EMAIL_TELLS];
  return [...new Set(all.filter(({ re }) => re.test(text)).map(({ label }) => label))];
}

/**
 * Em dashes are the most common tell in generated posts (about 4 in 10 in practice), so they are
 * fixed in code rather than spending a rewrite call on each: a dash becomes a comma, a leading
 * or trailing one is dropped. En dashes are left alone (number ranges like 9\u20135 are fine).
 */
export function replaceEmDashes(text: string): string {
  return text
    .replace(/^[ \t]*\u2014[ \t]*/gm, "")
    .replace(/[ \t]*\u2014[ \t]*$/gm, "")
    .replace(/[ \t]*\u2014[ \t]*/g, ", ");
}
