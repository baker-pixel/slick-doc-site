# Client progress and cycle strategy (replacing "projects")

Status: 2026-12-07. Phases 1-4 built, phase 5 partly (see the table). Companion to `client-knowledge.md` (claims).

## Why

The aim: show the client their progress, and let the AI reason from the last cycle's results to plan the next.
Today both jobs are done by one object, `client_projects`, and neither is done well.

Evidence (live DB, 2026-12-07):

- 27 projects = exactly 3 per client (seo, social, prospect), auto-created by the engines. All `in_progress`, none ever
  `completed`. 22 of 178 milestones done. The portal already presents them as "Your Agents" cards with a % bar.
- One `progress_percentage` means three things: SEO = audit issues fixed / total (`seoProject.ts`, can go DOWN when a
  re-audit finds more); social = posts published vs the month's plan; prospect = a third definition.
- Strategy (social pillars) is stored on the project row, so the row is both the plan and the progress display.
- `client_goals` has 1 row in total (Innermetrix SEO 83 -> 90). Progress toward what? Without goals a % is decoration.
- `client_cycles.plan` keys are `steps, learned, discovery, attempts, issues`: what ran, not what we committed to. So plan vs
  actual cannot be computed. `digest` keys are `social, prospect, learned, computed_at`.
- The review's learned lines are things like "23 of 23 reviewed posts were approved": 330 of 350 content items are
  approved and 8 rejected, so approval carries almost no signal.
- 51 of 307 calendar posts are `failed`. Delivery reliability is a bigger client-visible problem than any of the above.

## Model: three concepts instead of one

1. **Goal** (table exists: `client_goals`). What the client wants: metric, baseline, target, date. Persists across cycles.
   Progress is measured here and only here.
2. **Cycle** (table exists: `client_cycles`). One plan -> do -> review loop. The plan becomes typed (below).
3. **Work item.** Posts, SEO fixes, outreach batches. Already exist; unchanged.

`client_projects` / `project_milestones` are NOT dropped. Social pillars stay on the social project row (they regenerate on
their own 30-day clock, not per cycle) and SEO milestones are a legitimate fix backlog. They stop being the thing the client
reads as "progress" and stop being the unit the AI reasons over.

### Cycle plan v2 (`client_cycles.plan`, additive; `plan.version = 2`)

```
commitments: [{ id, engine, goal_id, label, unit, target }]   // "12 posts", "fix 5 SEO issues", "40 new leads"
bets:        [{ id, hypothesis, change, scope, metric, evidence }]  // existing Bet shape (cycleReview.ts), max 2
rationale:   { from_cycle_no, summary, evidence: [claim_id | metric ref] }  // why this plan follows from last cycle
```

### Cycle close (`client_cycles.digest`, additive)

```
delivery:      [{ commitment_id, target, actual, status: met | partial | missed }]   // plan vs actual, computed not written by AI
goal_progress: [{ goal_id, start, end, target }]
bet_verdicts:  [{ bet_id, verdict: worked | failed | inconclusive, evidence }]       // existing review output
```

Rules: `delivery` and `goal_progress` are computed in code from real tables. The AI only writes `rationale`, bets and
verdict wording, and code enforces the sample-size rule already in `cycleReview.ts` (small samples are "inconclusive").

### Metric registry

`goal.metric` was free text. `_shared/client/goalMetrics.ts` now holds the registry and reads every metric from
`cycle_window_metrics` (the same numbers the portal cycle card and the cycle review use) via `cycleReview.metricValue`.
A goal whose metric is not in the registry cannot be confirmed, so a goal can never silently stop updating.

Built (phase 1): `seo_score`, `posts`, `leads` only. Left out on purpose: `visits` (needs Google connected) and
`replies` / `opens` / `clicks` / `social_views` (counts too small at this volume to set a target on). Known weakness:
`leads` counts prospects FOUND, an activity measure driven by the tier's discovery batch, not a business outcome.
Replace it with replies or conversions once there is enough volume to set a target on them.

## The loop

```
goals --------------------------------------------+
  |                                                |
  v                                                |
PLAN(cycle N): goals + digest(N-1) + claims -> commitments + <=2 bets + rationale
  |
  v
DO: engines deliver work items against commitments
  |
  v
CLOSE(cycle N): delivery (code) + goal_progress (code) + bet_verdicts (AI, sample-size gated)
  |
  v
LEARN: verdicts and human edits -> claims (client-knowledge.md) -> next PLAN reads them
```

## What the client sees (Progress, replaces the agent % cards)

- Goals: baseline -> now -> target, as a trend, with the due date.
- Cycle timeline, newest first. Each cycle: what we committed to, what we delivered (met / partial / missed, plainly),
  what moved, what we are trying next and why (the rationale, in one or two sentences).
- A cycle's own progress completes and resets, so a client sees a win each cycle instead of an unfinishing bar.
- Later: "What we know about you" (claims) with edit / delete.

## Phases

| # | Change | Live behaviour change | Exit check |
|---|---|---|---|
| 0 | Investigate the 51 failed posts (cause by platform and client) | none | cause known, fix scoped |
| 1 | Goals: proposed from measured numbers + tier plan (deterministic, no model: targets come from baselines with fixed caps, each with its evidence); admin confirms in the client view; metric registry. BUILT, see `client-goals` | adds rows only; proposals are invisible to clients and to every reader (they filter `status = 'active'`) | every active client has a confirmed goal whose metric reads a real value |
| 2 | Plan v2 + close v2: commitments, rationale, delivery, goal_progress. BUILT (`cyclePlan.ts`); applies to cycles opened after deploy | plan JSON gains keys; old readers ignore them | every closed cycle has computed `delivery` |
| 3 | Bet verdicts and client feedback -> claims. BUILT (`cycleClaims.ts`); verdict claims only in live review mode; usable learnings (2+ cycles of evidence) join `learned` | learnings gain evidence | a learning cites its bet / content ids |
| 4 | Client Progress view; retire % cards. BUILT: commitments/delivery card on the existing cycle page, goals read the registry value, % bars removed from the agent cards | portal UI | client can see goal trend + last cycle delivery |
| 5 | Rename internal concepts (SEO milestones -> fix list); stop auto-creating generic project rows. PARTLY: no client surface reads project % any more. Project rows are still created, on purpose: the Agent cards, social pillars and the SEO fix list are built from them, and the prospect row is only a funnel mirror whose card would disappear. Removing them needs the cards rebuilt from engine data first | internal | no code reads project % for the client |

Each phase ships on its own and is reversible. Phases 1-3 are invisible to clients, so they are safe during the MVP
test window (the freeze covers the client-portal surface; phase 4 is the one that touches it and waits).

## Risks

- **Goals chosen badly make everything look worse.** An unreachable target reads as failure. Propose conservatively, show
  the reasoning, require a human to confirm, and prefer metrics we can already measure.
- **Plan-vs-actual exposes misses.** That is the point, but copy matters: "5 of 12 posts published, 7 failed to send, we are
  fixing it" is honest; a bare red bar is not. Fix delivery (phase 0) before showing it to clients.
- **Tiny samples.** 16 clients, 8 rejections. Verdicts stay "inconclusive" until thresholds are met; the UI says so.
- **Double bookkeeping** during the transition. Phases 1-3 only add keys and rows, so old readers keep working.

## Open questions (defaults chosen; tell me if wrong)

1. Who confirms goals? Default: admin first, client sees them in phase 4. Alternative: the client confirms in onboarding.
2. One goal per engine, or one per client? Default: up to 3 per client, at most one per engine.
3. Do tiers change commitments? Default: yes, commitments come from `tierPolicy` so the plan matches what they pay for.

## Out of scope

Dropping `client_projects`, new engines, a graph visualization, cross-client benchmarking.
