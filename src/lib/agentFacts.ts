// What each agent card says it has actually done. Pure (no imports) so it is unit tested from
// supabase/functions/_shared/portal/agentFacts.test.ts. Everything here must come from tables a
// client can read: content_calendar, seo_audits, and the client_outreach_stats RPC. agent_runs and
// generated_content are admin-only, so they are not used.

export type AgentKind = "seo" | "social" | "prospect";

export interface CalendarRow {
  status: string;
  published_at: string | null;
  scheduled_for: string | null;
  updated_at: string | null;
}
export interface AuditRow { score: number | null; created_at: string }
export interface OutreachStats { emailed: number; opened: number; replied: number; bounced?: number; converted?: number }

export interface Tile { label: string; value: string; tone?: "warn" }
export interface Facts { tiles: Tile[]; lastActivityAt: string | null; warning?: string }

const DAY = 86_400_000;
export const FAILED_WINDOW_DAYS = 14;

const maxIso = (xs: (string | null | undefined)[]): string | null => {
  const ok = xs.filter((x): x is string => !!x && !Number.isNaN(Date.parse(x)));
  return ok.length ? ok.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b)) : null;
};

export function socialFacts(rows: CalendarRow[], now = Date.now()): Facts {
  const d = new Date(now);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const published = rows.filter((r) => r.status === "published");
  const publishedThisMonth = published.filter((r) => r.published_at && Date.parse(r.published_at) >= monthStart).length;
  const upcoming = rows.filter((r) => r.status === "scheduled" && r.scheduled_for && Date.parse(r.scheduled_for) >= now).length;
  const failed = rows.filter((r) => r.status === "failed" && r.updated_at && now - Date.parse(r.updated_at) <= FAILED_WINDOW_DAYS * DAY).length;
  const tiles: Tile[] = [
    { label: "Published this month", value: String(publishedThisMonth) },
    { label: "Scheduled ahead", value: String(upcoming) },
  ];
  if (failed > 0) tiles.push({ label: `Didn't publish (last ${FAILED_WINDOW_DAYS} days)`, value: String(failed), tone: "warn" });
  return {
    tiles,
    lastActivityAt: maxIso(published.map((r) => r.published_at)),
    warning: failed > 0
      ? `${failed} post${failed === 1 ? "" : "s"} didn't publish. Check that your social accounts are still connected.`
      : undefined,
  };
}

export function seoFacts(audit: AuditRow | null, fixesWaiting: number): Facts {
  return {
    tiles: [
      { label: "Site score", value: audit?.score != null ? `${Math.round(audit.score)}/100` : "Not scanned yet" },
      { label: "Fixes waiting", value: String(fixesWaiting) },
    ],
    lastActivityAt: audit?.created_at ?? null,
  };
}

export function prospectFacts(stats: OutreachStats | null): Facts {
  if (!stats) return { tiles: [], lastActivityAt: null };
  return {
    tiles: [
      { label: "Contacted", value: String(stats.emailed) },
      { label: "Opened", value: String(stats.opened) },
      { label: "Replied", value: String(stats.replied) },
    ],
    lastActivityAt: null,
  };
}

/** "3 hours ago" style label without a dependency, so it is testable. */
export function ago(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const days = Math.round(h / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

// ---- Agent state: the one word a client reads first ----

export type AgentState = "needs_you" | "working" | "setting_up" | "paused" | "done";

export interface StateInput {
  projectStatus: string;
  /** Set when the agent cannot start until the client does something. */
  blockedReason?: string | null;
  /** Set when something the agent did went wrong in a way the client can act on. */
  warning?: string | null;
}

export function agentState(i: StateInput): AgentState {
  if (i.blockedReason || i.warning) return "needs_you";
  if (i.projectStatus === "awaiting_setup") return "setting_up";
  if (i.projectStatus === "on_hold") return "paused";
  if (i.projectStatus === "completed") return "done";
  return "working";
}

export const STATE_LABEL: Record<AgentState, string> = {
  needs_you: "Needs you",
  working: "Working",
  setting_up: "Setting up",
  paused: "Paused",
  done: "Done",
};

const STATE_ORDER: AgentState[] = ["needs_you", "working", "setting_up", "paused", "done"];

/** Agents that need the client first. Stable for ties. */
export function sortByState<T>(items: T[], stateOf: (t: T) => AgentState): T[] {
  return items
    .map((t, i) => ({ t, i }))
    .sort((a, b) => STATE_ORDER.indexOf(stateOf(a.t)) - STATE_ORDER.indexOf(stateOf(b.t)) || a.i - b.i)
    .map((x) => x.t);
}

/** One sentence that answers "is everything running?". */
export function summaryLine(states: AgentState[]): string {
  const n = states.length;
  if (n === 0) return "";
  const count = (s: AgentState) => states.filter((x) => x === s).length;
  const need = count("needs_you");
  const working = count("working");
  const setting = count("setting_up");
  const noun = (k: number) => (k === 1 ? "agent" : "agents");
  if (need > 0) {
    const rest = working > 0 ? ` ${working} ${working === 1 ? "is" : "are"} working.` : "";
    return `${need} ${noun(need)} ${need === 1 ? "needs" : "need"} you.${rest}`;
  }
  if (working === n) return n === 1 ? "Your agent is working." : `All ${n} agents are working.`;
  if (setting === n) return n === 1 ? "Your agent is being set up." : "Your agents are being set up.";
  if (working > 0) return `${working} of ${n} agents are working. ${n - working} not running yet.`;
  return `${n} ${noun(n)}, none running right now.`;
}
