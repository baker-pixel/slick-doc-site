import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { checkPipelineAuth } from "../_shared/core/auth.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tierPolicy } from "../_shared/billing/tierPolicy.ts";
import { filterEngagedClients } from "../_shared/client/engagedClients.ts";
import { hasBusinessContext } from "../_shared/client/businessContext.ts";
import { isBudgetCapped, trimToBudget, windowBudget } from "../_shared/social/strategist/socialBudget.ts";
import { allocateCounts, earliestNewSlot, planDrift, remainingSlots, windowQuota } from "../_shared/social/strategist/channelPlan.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// dayOfWeek: 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
// weekFilter: only create in these week-of-month numbers (1–5). Omit = every week.
type WeeklySlot = {
  dayOfWeek: number;
  platform: string;
  content_type: string;
  titlePrefix: string;
  weekFilter?: number[];
};

// ─── Schedule derived from tier policy ──────────────────────────────────────
// tierPolicy.social is the single source of truth: contentTypes gates which
// channels a plan gets, postsPerMonth is the volume budget. Candidates are
// taken in order while they fit the budget, so scheduled volume never exceeds
// what the tier is sold as (the old hardcoded table produced ~2x).
//
// policyType maps to tierPolicy contentTypes; content_type on the slot is
// what fill-scheduled-content's prompt switch expects.
// google_post and email_newsletter candidates removed -- both only ever
// published via n8n (now fully removed, see git history), and neither has a
// replacement publisher. Social platforms are only scheduled once the client
// has a connected Post for Me account for them (see buildWeeklyPlan) --
// scheduling an unconnected platform just produced a guaranteed "No PfM
// account" failure + alert when the post came due. The window rolls forward
// on every run, so connecting a platform later picks it up automatically.
const SLOT_CANDIDATES: Array<{ policyType: string; perMonth: number; slot: WeeklySlot }> = [
  { policyType: "social_post",      perMonth: 4, slot: { dayOfWeek: 2, platform: "linkedin",  content_type: "social_post", titlePrefix: "LinkedIn Post" } },
  { policyType: "social_post",      perMonth: 4, slot: { dayOfWeek: 1, platform: "facebook",  content_type: "social_post", titlePrefix: "Facebook Post" } },
  { policyType: "social_post",      perMonth: 2, slot: { dayOfWeek: 5, platform: "instagram", content_type: "social_post", titlePrefix: "Instagram Post", weekFilter: [1, 3] } },
  // Blog slots paused (no blog app/feature yet) -- re-add a blog_post candidate here and
  // "blog_post" to tierPolicy.ts transformation.contentTypes to bring them back.
  { policyType: "social_post",      perMonth: 2, slot: { dayOfWeek: 4, platform: "twitter",   content_type: "social_post", titlePrefix: "Twitter Post",   weekFilter: [1, 3] } },
];

// Transformation is sold as 20 posts/month, which the default pattern above
// (at most 12) can't reach. Its own weekly pattern: 2 LinkedIn + 2 Facebook +
// 1 Instagram a week, then trimmed to the tier budget (see socialBudget.ts).
// Twitter stays biweekly and, like the others, only when connected.
const TRANSFORMATION_CANDIDATES: WeeklySlot[] = [
  { dayOfWeek: 1, platform: "facebook",  content_type: "social_post", titlePrefix: "Facebook Post" },
  { dayOfWeek: 2, platform: "linkedin",  content_type: "social_post", titlePrefix: "LinkedIn Post" },
  { dayOfWeek: 3, platform: "facebook",  content_type: "social_post", titlePrefix: "Facebook Post" },
  { dayOfWeek: 4, platform: "linkedin",  content_type: "social_post", titlePrefix: "LinkedIn Post" },
  { dayOfWeek: 5, platform: "instagram", content_type: "social_post", titlePrefix: "Instagram Post" },
  { dayOfWeek: 4, platform: "twitter",   content_type: "social_post", titlePrefix: "Twitter Post", weekFilter: [1, 3] },
];

// Platforms that publish through Post for Me. Blog is not one of them (it is
// marked published directly), so it never needs a connected account.
const PFM_PLATFORMS = new Set(["linkedin", "facebook", "instagram", "twitter"]);

// ponytail: postsPerMonth budget cap disabled per request -- every candidate
// matching the tier's allowed content types gets scheduled, uncapped. Re-add
// the `c.perMonth > budget` check (removed here) to bring the cap back.
function buildWeeklyPlan(tier: string | null | undefined, connectedPlatforms: Set<string>): WeeklySlot[] {
  const social = tierPolicy(tier).social;
  const allowed = new Set(social.contentTypes);
  const plan: WeeklySlot[] = [];
  if (isBudgetCapped(tier)) {
    for (const slot of TRANSFORMATION_CANDIDATES) {
      if (PFM_PLATFORMS.has(slot.platform) && !connectedPlatforms.has(slot.platform)) continue;
      plan.push(slot);
    }
    return plan;
  }
  for (const c of SLOT_CANDIDATES) {
    if (!allowed.has(c.policyType)) continue;
    if (PFM_PLATFORMS.has(c.slot.platform) && !connectedPlatforms.has(c.slot.platform)) continue;
    plan.push(c.slot);
  }
  return plan;
}

const PLATFORM_LABEL: Record<string, string> = {
  facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", twitter: "Twitter",
};

// ─── Channel-plan scheduling ────────────────────────────────────────────────
// For a client with client_channel_plan rows: the tier quota for the window is
// split across the chosen channels (per publication -- one calendar row is one
// post on one channel) and each channel's slots are spread evenly across the
// window. The split is snapshotted on the cycle the first time it is used, so
// later edits to the plan apply from the next cycle. Unconnected channels are
// skipped, never redistributed: their slots simply are not created until the
// account reconnects. Unlike the legacy path this is a hard budget for every
// tier, and re-runs only top up each channel's shortfall. Channels alternate
// days (see placeSlots): no two channels post on the same day while the window
// has room.
async function planRowsForClient(
  supabase: any,
  client: { id: string },
  tier: string,
  weights: Record<string, number>,
  cycle: { id: string; period_start: string; period_end: string; channel_plan: any } | undefined,
  connected: Set<string>,
  todayStart: Date,
): Promise<any[]> {
  const rangeStart = cycle ? new Date(cycle.period_start) : todayStart;
  const rangeEnd = cycle ? new Date(cycle.period_end) : new Date(todayStart.getTime() + 28 * 24 * 60 * 60 * 1000);

  let counts: Record<string, number> | undefined = cycle?.channel_plan?.counts;
  if (!counts) {
    const quota = windowQuota(tierPolicy(tier).social.postsPerMonth, rangeStart, rangeEnd);
    counts = allocateCounts(weights, quota);
    if (cycle) {
      await supabase.from("client_cycles")
        .update({ channel_plan: { quota, counts, weights, snapshotted_at: new Date().toISOString() } })
        .eq("id", cycle.id)
        .is("channel_plan", null);
    }
  }

  const { data: existing } = await supabase
    .from("content_calendar")
    .select("platform, scheduled_for")
    .eq("client_account_id", client.id)
    .gte("scheduled_for", rangeStart.toISOString())
    .lt("scheduled_for", rangeEnd.toISOString());
  // One pass across all channels so they take turns on different days (see
  // remainingSlots/placeSlots). Failed rows count toward each channel's quota.
  const slots = remainingSlots({
    counts,
    connected,
    existing: (existing || []).map((s: any) => ({ platform: s.platform, day: dateKey(new Date(s.scheduled_for)) })),
    rangeStart,
    rangeEnd,
    todayStart,
    notBefore: earliestNewSlot(),
  });
  const rows: any[] = slots.map((slot) => ({
    client_account_id: client.id,
    title: `${PLATFORM_LABEL[slot.platform] ?? slot.platform} Post — ${dateLabel(slot.at)}`,
    content: `[Auto-generated placeholder — content will be created by AI]`,
    content_type: "social_post",
    platform: slot.platform,
    scheduled_for: slot.at.toISOString(),
    status: "draft",
    client_approved: false,
    ...(cycle ? { cycle_id: cycle.id } : {}),
  }));
  return rows;
}

// Return the Monday of the week containing `from`
function getMondayOfWeek(from: Date): Date {
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0=Sun
  const offset = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + offset);
  return d;
}

function weekOfMonth(date: Date): number {
  return Math.ceil(date.getDate() / 7);
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10); // YYYY-MM-DD
}

function dateLabel(date: Date): string {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  try {
    const body = await req.json().catch(() => ({}));
    if (!(await checkPipelineAuth(req, supabase, body.password))) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const specificClientId: string | undefined = body.client_id;

    // Fetch active clients
    let clientQuery = supabase
      .from("client_accounts")
      .select("id, tier, business_name, industry, context_profile")
      .eq("status", "active");

    if (specificClientId) {
      clientQuery = clientQuery.eq("id", specificClientId);
    }

    const { data: rawClients, error: clientsErr } = await clientQuery;
    if (clientsErr) throw new Error(`Failed to fetch clients: ${clientsErr.message}`);
    // Skip clients whose portal invite was never accepted -- nobody could
    // review the drafts, so scheduling for them just burns spend on content
    // that auto-deletes unseen.
    const engagedClients = await filterEngagedClients(supabase, rawClients ?? []);
    // Skip clients missing real business info too -- fill-scheduled-content
    // would refuse to fill these slots anyway (same hasBusinessContext gate),
    // so creating them here just leaves dead placeholders in the calendar.
    const clients = engagedClients.filter((c: any) => hasBusinessContext(c));
    if (!clients || clients.length === 0) {
      return new Response(
        JSON.stringify({ success: true, message: "No active clients with accepted portal access found" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Rolling window starting from this week's Monday. Clients with an active
    // work cycle are scheduled to the END of that cycle instead of a fixed 28
    // days (see cycleByClient below), so one paid period = one fully scheduled
    // period; the wide query window just has to cover the longest cycle.
    const windowStart = getMondayOfWeek(new Date());
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const windowEnd = new Date(windowStart);
    windowEnd.setDate(windowEnd.getDate() + 70);

    // Fetch all existing slots in the window in one query (all clients)
    const clientIds = clients.map((c: any) => c.id);
    const { data: existingSlots } = await supabase
      .from("content_calendar")
      .select("client_account_id, platform, scheduled_for")
      .in("client_account_id", clientIds)
      .not("status", "in", '("failed")')
      .gte("scheduled_for", windowStart.toISOString())
      .lt("scheduled_for", windowEnd.toISOString());

    // Dedup set: "clientId:platform:YYYY-MM-DD"
    const occupied = new Set<string>();
    for (const slot of existingSlots || []) {
      occupied.add(`${slot.client_account_id}:${slot.platform}:${dateKey(new Date(slot.scheduled_for))}`);
    }

    const { data: connectedAccounts } = await supabase
      .from("client_postforme_accounts")
      .select("client_id, platform")
      .in("client_id", clientIds)
      .eq("status", "connected");
    const connectedByClient = new Map<string, Set<string>>();
    for (const acct of connectedAccounts || []) {
      if (!connectedByClient.has(acct.client_id)) connectedByClient.set(acct.client_id, new Set());
      connectedByClient.get(acct.client_id)!.add(acct.platform);
    }

    // Active cycle per client: the one that has not ended yet. period_start is
    // deliberately not compared to now -- a sweep-created cycle's start is
    // end-minus-30-days and can sit a few hours ahead of the run.
    const nowIso = new Date().toISOString();
    const { data: activeCycles } = await supabase
      .from("client_cycles")
      .select("id, client_account_id, period_start, period_end, channel_plan")
      .in("client_account_id", clientIds)
      .in("status", ["planning", "active"])
      .gt("period_end", nowIso)
      .order("period_end", { ascending: false });
    const cycleByClient = new Map<string, { id: string; period_start: string; period_end: string; channel_plan: any }>();
    for (const c of activeCycles || []) {
      if (!cycleByClient.has(c.client_account_id)) cycleByClient.set(c.client_account_id, c);
    }

    // Channel plans: clients with active rows are scheduled from their chosen
    // channel split (see planRowsForClient); everyone else keeps the legacy
    // weekly table below.
    const { data: planRows } = await supabase
      .from("client_channel_plan")
      .select("client_account_id, platform, weight")
      .in("client_account_id", clientIds)
      .eq("active", true);
    const planWeightsByClient = new Map<string, Record<string, number>>();
    for (const r of planRows || []) {
      if (!planWeightsByClient.has(r.client_account_id)) planWeightsByClient.set(r.client_account_id, {});
      planWeightsByClient.get(r.client_account_id)![r.platform] = r.weight;
    }

    const allRows: any[] = [];
    const summary: { client: string; tier: string; created: number }[] = [];

    for (const client of clients) {
      const tier = (client.tier || "foundation").toLowerCase();

      const channelWeights = planWeightsByClient.get(client.id);
      if (channelWeights && Object.keys(channelWeights).length > 0) {
        // A channel on the plan that this cycle's split never counted gets no
        // posts until the next cycle. That is by design for client edits, but
        // nobody should find out from the client, so raise it for an admin.
        const drift = planDrift({
          weights: channelWeights,
          connected: connectedByClient.get(client.id) ?? new Set(),
          snapshotCounts: cycleByClient.get(client.id)?.channel_plan?.counts,
        });
        if (drift.length > 0) {
          const cyc = cycleByClient.get(client.id)!;
          await supabase.from("automation_alerts").insert({
            alert_type: "channel_plan_drift",
            severity: "warning",
            title: `${client.business_name}: ${drift.join(", ")} on the plan but not scheduled this cycle`,
            message: `${client.business_name}'s channel plan includes ${drift.join(", ")}, but the current cycle's split (snapshotted before it was added) gives it no posts, so none will be created before the cycle ends ${new Date(cyc.period_end).toISOString().slice(0, 10)}. They start with the next cycle.`,
            source: "auto-schedule-content",
            metadata: { client_id: client.id, channels: drift, cycle_id: cyc.id, timestamp: new Date().toISOString() },
          }).select().maybeSingle(); // best effort
        }
        const planned = await planRowsForClient(
          supabase, client, tier, channelWeights, cycleByClient.get(client.id),
          connectedByClient.get(client.id) ?? new Set(), todayStart,
        );
        summary.push({ client: client.business_name, tier, created: planned.length });
        allRows.push(...planned);
        continue;
      }

      const plan: WeeklySlot[] = buildWeeklyPlan(tier, connectedByClient.get(client.id) ?? new Set());
      const clientRows: any[] = [];

      // Cycle clients: schedule from the cycle start (never the past) to its
      // end. Others keep the 4-week rolling window.
      const cycle = cycleByClient.get(client.id);
      const cycleStart = cycle ? new Date(cycle.period_start) : null;
      const cycleEnd = cycle ? new Date(cycle.period_end) : null;
      const weeks = cycleEnd
        ? Math.min(10, Math.ceil((cycleEnd.getTime() - windowStart.getTime()) / (7 * 24 * 60 * 60 * 1000)))
        : 4;

      for (let week = 0; week < weeks; week++) {
        const mondayOfThisWeek = new Date(windowStart);
        mondayOfThisWeek.setDate(mondayOfThisWeek.getDate() + week * 7);

        for (const item of plan) {
          const slotDate = new Date(mondayOfThisWeek);
          slotDate.setDate(slotDate.getDate() + (item.dayOfWeek - 1)); // Mon+0, Tue+1 ...
          slotDate.setHours(9, 0, 0, 0);

          // The window starts on this week's Monday, so early-week slots can
          // land before today (e.g. a client onboarded on Tuesday would get a
          // Monday post dated before they existed). Never schedule in the past.
          if (slotDate.getTime() < todayStart.getTime()) continue;
          if (cycleStart && slotDate.getTime() < cycleStart.getTime()) continue;
          if (cycleEnd && slotDate.getTime() >= cycleEnd.getTime()) continue;

          // Respect month-based filters (blog once/twice a month)
          if (item.weekFilter && !item.weekFilter.includes(weekOfMonth(slotDate))) {
            continue;
          }

          const key = `${client.id}:${item.platform}:${dateKey(slotDate)}`;
          if (occupied.has(key)) continue; // already have content for that day/platform

          clientRows.push({
            client_account_id: client.id,
            title: `${item.titlePrefix} — ${dateLabel(slotDate)}`,
            content: `[Auto-generated placeholder — content will be created by AI]`,
            content_type: item.content_type,
            platform: item.platform,
            scheduled_for: slotDate.toISOString(),
            status: "draft",
            client_approved: false,
            ...(cycle ? { cycle_id: cycle.id } : {}),
          });

          occupied.add(key); // prevent same slot appearing twice if plan has duplicates
        }
      }

      // Capped tiers: keep only what still fits the budget once slots already
      // in this window are counted, so re-runs never top the cycle up past it.
      const budgetWindow = cycleStart && cycleEnd
        ? { start: cycleStart, end: cycleEnd }
        : null;
      const budget = windowBudget(tier, budgetWindow);
      const rangeStart = budgetWindow ? budgetWindow.start.getTime() : todayStart.getTime();
      const rangeEnd = budgetWindow ? budgetWindow.end.getTime() : todayStart.getTime() + 28 * 24 * 60 * 60 * 1000;
      const alreadyScheduled = (existingSlots || []).filter((s: any) => {
        const t = new Date(s.scheduled_for).getTime();
        return s.client_account_id === client.id && t >= rangeStart && t < rangeEnd;
      }).length;
      const keptRows = trimToBudget(clientRows, budget, alreadyScheduled);

      summary.push({ client: client.business_name, tier, created: keptRows.length });
      allRows.push(...keptRows);
    }

    if (allRows.length > 0) {
      const { error: insertErr } = await supabase.from("content_calendar").insert(allRows);
      if (insertErr) throw new Error(`Batch insert failed: ${insertErr.message}`);
    }

    // Slots that already existed inside a cycle (from the rolling scheduler) belong to it too.
    for (const [clientId, cy] of cycleByClient) {
      await supabase.from("content_calendar").update({ cycle_id: cy.id })
        .eq("client_account_id", clientId).is("cycle_id", null)
        .gte("scheduled_for", cy.period_start).lt("scheduled_for", cy.period_end);
    }

    console.log(`auto-schedule-content: ${allRows.length} slots across ${clients.length} clients`);

    return new Response(
      JSON.stringify({ success: true, total_created: allRows.length, clients: summary }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("auto-schedule-content error:", error);

    try {
      const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      await sb.from("automation_alerts").insert({
        alert_type: "function_error",
        severity: "error",
        title: "Error in auto-schedule-content",
        message: error instanceof Error ? error.message : "Unknown error",
        source: "auto-schedule-content",
        metadata: { timestamp: new Date().toISOString() },
      });
    } catch (_) { /* ignore */ }

    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
