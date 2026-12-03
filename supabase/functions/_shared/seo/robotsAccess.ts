// Which AI crawlers a robots.txt lets in. Pure, no I/O, so it is unit tested.
//
// Source: marketingskills `ai-seo` skill, "AI Bot Access Check". The point it makes,
// and the reason this is not a flat "does robots.txt mention GPTBot" regex:
//   - Search-discovery, user-triggered retrieval and model-training crawlers are
//     different things. Blocking a TRAINING bot (GPTBot, ClaudeBot) does not stop a
//     site being cited, so it must not lower an AI-visibility score.
//   - A named `User-agent` group REPLACES the `*` group for that bot (it does not
//     add to it), so `User-agent: *` allowing everything does not help a bot that
//     has its own group with `Disallow: /`.

export const AI_SEARCH_BOTS = ["OAI-SearchBot", "PerplexityBot", "Claude-SearchBot"] as const;
export const AI_RETRIEVAL_BOTS = ["ChatGPT-User", "Claude-User", "Perplexity-User"] as const;
export const AI_TRAINING_BOTS = ["GPTBot", "ClaudeBot", "Google-Extended"] as const;

interface Group { agents: string[]; allowAll: boolean; blockAll: boolean }

/** Group a robots.txt by User-agent block. Only root-level rules matter here ("/" allowed or not). */
export function parseRobots(body: string): Group[] {
  const groups: Group[] = [];
  let cur: Group | null = null;
  let lastWasAgent = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      // Consecutive User-agent lines share one rule set.
      if (!cur || !lastWasAgent) {
        cur = { agents: [], allowAll: false, blockAll: false };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === "disallow" && val === "/") cur.blockAll = true;
    if (key === "allow" && val === "/") cur.allowAll = true;
  }
  return groups;
}

/** True when `bot` may crawl the site root. No robots.txt (empty body) means allowed. */
export function isBotAllowed(groups: Group[], bot: string): boolean {
  const name = bot.toLowerCase();
  const own = groups.find((g) => g.agents.includes(name));
  const group = own ?? groups.find((g) => g.agents.includes("*"));
  if (!group) return true;
  return !(group.blockAll && !group.allowAll);
}

export interface AiBotAccess {
  blockedSearch: string[];
  blockedRetrieval: string[];
  /** Informational only: a training opt-out is a legitimate choice and never costs points. */
  blockedTraining: string[];
}

export function aiBotAccess(robotsBody: string): AiBotAccess {
  const groups = parseRobots(robotsBody);
  const blocked = (bots: readonly string[]) => bots.filter((b) => !isBotAllowed(groups, b));
  return {
    blockedSearch: blocked(AI_SEARCH_BOTS),
    blockedRetrieval: blocked(AI_RETRIEVAL_BOTS),
    blockedTraining: blocked(AI_TRAINING_BOTS),
  };
}

/** 0-7: search bots weigh most (that is what feeds citations), retrieval bots add the last point. */
export function aiBotAccessScore(robotsBody: string): number {
  const a = aiBotAccess(robotsBody);
  const searchAllowed = AI_SEARCH_BOTS.length - a.blockedSearch.length;
  const points = [0, 2, 4, 6][searchAllowed] ?? 0;
  return points + (a.blockedRetrieval.length === 0 ? 1 : 0);
}
