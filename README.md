# Orange Door Marketing

Marketing site, client portal and admin panel for Orange Door Marketing, plus the
agentic back end that runs SEO, prospecting, social and reporting for each client.

## Stack

| Layer | Tech |
| --- | --- |
| Frontend | React 18, Vite, TypeScript, Tailwind, shadcn/ui |
| Backend | Supabase (Postgres, Auth, Storage, Edge Functions on Deno, pg_cron) |
| Hosting | Vercel (static app plus `api/` functions for PDF and brand rendering) |
| AI | OpenAI (primary) with Groq gpt-oss fallback, via `supabase/functions/_shared/ai/ai.ts` |
| Email | Resend (webhook for replies), optional per-client SMTP |
| Social publishing | Post for Me, plus direct Facebook, LinkedIn and X OAuth |
| Billing | Stripe |
| WordPress | `wp-plugin/orangedoor.php`, connects client sites for scans, fixes and first-party traffic |

## Repository layout

```
src/
  apps/          Three entry apps: MarketingApp, ClientApp (portal), AdminApp
  pages/         Route-level pages, grouped by app: marketing/, portal/, admin/
  components/    UI (admin/, client-portal/, ui/ for shadcn)
  lib/           Shared helpers and API wrappers
  integrations/  Generated Supabase client and types
api/             Vercel functions (report PDF render, brand asset render)
supabase/
  functions/     Edge functions (index in functions/README.md); _shared/ holds common logic
                 grouped by domain (billing, outreach, social, seo, ...)
  migrations/    SQL migrations, applied in filename order
scripts/         Build and smoke-test scripts
wp-plugin/       WordPress plugin source
public/          Static assets; public/downloads/ is the built plugin zip served to users
```

`public/downloads/orange-door.php` and the zip must match `wp-plugin/orangedoor.php`.
Nothing checks that they match automatically, so after changing the plugin, recopy it and
rebuild the zip.

## Social posts and images

How a post goes from a plan to a published image. The code lives in
`supabase/functions/` (entry points) and `supabase/functions/_shared/social/` (logic).

### Flow

```
fill-scheduled-content (daily 07:00 UTC)
  writes each slot's caption (social-post playbook)
  then calls generate-social-images-batch
        |
        v
generate-social-images-batch      builds one image prompt per slot that has no image
  plain-photo slots  -> OpenAI Batch, /v1/images/generations
  ad-style slots     -> OpenAI Batch, /v1/images/edits (logo and screens as references)
        |
check-image-batches (every 5 min) polls OpenAI, saves finished images to
        |                          content_calendar.metadata.image_url
        v
sync-fill-missing-images (every 15 min)   fallback, one direct call per run
  fills slots the batch never covered, whose batch failed, or that publish within 4 hours
        |
        v
publish-scheduled-content (every 15 min) -> postforme-publish-post
  last resort: generates an image itself if a post still has none
```

Everything reads and writes `content_calendar.metadata`: `image_url`, `image_concept`,
`image_style_id`, `image_batch_id`, `image_batch_status`, `image_attempts` (a slot gives up
after 3 failed attempts), `image_feedback` (a client's request for a new image).
Model: `gpt-image-2`. Sizes: Instagram 1024x1280 (4:5), Facebook, LinkedIn and X 1536x1024.

### Two image styles

**Plain photo** (default). `social/designer/creativeImagePrompt.ts` picks a photographic style, writes a scene
from the caption and the client's context profile, and avoids repeating the client's recent
images (`loadRecentImageLedger`). No words are drawn in the image.

**Ad style** (opt in per client). A finished Facebook and Instagram feed ad on a 4:5 canvas,
with one headline drawn into the picture, in the client's colours and font, and the real logo
as a small badge. Used for Instagram and Facebook posts only. LinkedIn and X stay plain photos.
It is on when the client's `context_profile` has both `image_branding: true` and
`ad_template: true`, and the client has confirmed brand colours. If anything in the ad
path fails, the post falls back to the plain-photo style.

Steps for one ad image (`social/designer/adCreative.ts`, `social/designer/brandDesign.ts`):

1. **Brand DNA** (`social/designer/brandDna.ts`): reads the client's confirmed `brand_assets` rows: colours
   (`color`), fonts (`font`), logo (`logo`), tone and tagline (`brand_voice`). Unconfirmed
   rows are ignored.
2. **Headline** (`writeHeadline`, playbook `post-image-headline`): 2 to 9 words that carry the
   caption's one point. `overlayProblems` rejects dashes, quote marks, numbers the post does not
   state, hype words (unlock, elevate, transform...), anything on the client's never-say list.
   Two attempts, then the post uses the plain-photo style.
3. **Idea** (`writeAdIdea`, playbook `fb-ig-ad`): picks an angle (pain point, outcome, identity,
   curiosity), names the one concrete subject the caption is about, and writes the scene.
4. **Caption match check** (`sceneMatchesCaption`): a second, cheap model call checks the scene
   shows the caption's subject, not just a mood. One rewrite on a miss, then plain photo.
   `cleanScene` also drops any sentence that mentions text or carries a quoted line, so the
   picture cannot pick up a second headline.
5. **References** (`loadAdReferences`): from the private `brand-assets` bucket, one confirmed
   logo plus up to three images uploaded as `app_screen` or `product_image`, only from the
   client's own folder, 4 MB each. The prompt tells the model to reproduce the logo exactly
   and to show real screens exactly. No other images are sent.
6. **Prompt** (`assembleAdPrompt`): format, brand, product, angle, the exact headline, scene,
   palette hex codes with names, mood, typography, safe zone, realism rules, avoid list, the
   client's never list. No button: a button on an image cannot be clicked. A call-to-action line
   appears only if the client has `ad_cta`.
7. **Image**: with references, `/v1/images/edits` (batched as JSON with data URLs, or
   multipart in the direct path); without, a plain generation. If OpenAI rejects a reference,
   the direct path retries once without references.

Other `context_profile` settings: `ui_brief` (one or two sentences describing the app screen,
used when no real screens are uploaded), `ad_cta` (short call-to-action line, off by default),
`image_never` (things never to show).

### Batch or direct

| Path | Used for | Cost and timing |
| --- | --- | --- |
| Batch API (`generate-social-images-batch` + `check-image-batches`) | plain photos, and ad images | about half price, finishes within 24 hours |
| Direct (`sync-fill-missing-images`) | fallback for failed or late slots, and admin forced runs | full price, one image per run, about 150 s |

A batch is capped at 6 ad images per run and 5 MB of references per image to stay inside
function memory. The function platform cuts a request off at 150 seconds of idle time: the
ad path counts the attempt before the paid call so a killed run still counts.
`generate-social-images-batch` is called from the end of `fill-scheduled-content`, so a
timeout in that function can skip that day's batch (the 15-minute fallback still fills
posts that are close to publishing).

### Turning ad style on or off

There is no admin switch in the app yet. Set it in the database:

```sql
-- on for one client
update client_accounts set context_profile = coalesce(context_profile,'{}'::jsonb)
  || '{"image_branding":true,"ad_template":true}'::jsonb where id = '<client id>';
-- off for one client
update client_accounts set context_profile = context_profile - 'image_branding' - 'ad_template'
  where id = '<client id>';
```

Clients can edit their own `context_profile` from the portal, so these flags are not an
admin-only control yet. Turning it on only affects posts that do not have an image yet.

### Previewing one image

`sync-fill-missing-images` with `{"preview_post_id": "<content_calendar id>"}` generates one
image for that post and returns `{url, headline, concept, references, prompt}`. It does not
change the post. It needs the pipeline auth (internal secret, plus an `Authorization` bearer
for the gateway). It takes 2 to 3 minutes. The client must be opted in for the preview to
use the ad style.

### Playbooks

Playbooks are short markdown files of writing and art-direction rules that are added to a
model prompt, in `supabase/functions/_shared/playbooks/`. Keeping the rules in one reviewed
file stops every prompt from growing its own copy. Each has front matter (`name`, `version`,
`use`). Use one with `playbook("name")`.

| Playbook | Used by | What it controls |
| --- | --- | --- |
| `social-post` | `fill-scheduled-content` | how organic social captions are written |
| `post-image-headline` | `writeHeadline` | the one headline drawn on an ad image |
| `fb-ig-ad` | `writeAdIdea` | how an art director turns a post into an ad scene |
| `outreach-email` | `run-prospect-drip` | cold and follow-up outreach emails |
| `email-template` | `generate-email-template` | admin email templates and campaigns |

Edge functions cannot read loose files at runtime, so after editing any `.md` regenerate the
bundled file and redeploy every function that imports it:

```sh
cd supabase/functions/_shared/playbooks
deno run --allow-read --allow-write build.ts
```

`playbooks.test.ts` fails when `generated.ts` is stale (run tests with `--allow-read`).
Rules that must always hold are also checked in code (`overlayProblems`, `cleanScene`), not
only written in a playbook, because a prompt can be ignored.

### Social strategist

The step in the cycle loop that acts on the cycle review. Code in `_shared/social/strategist/strategist.ts` and
`socialBrief.ts`; the cycle step is `social_brief` in `start-client-cycle`; `build-social-brief` runs it on demand.

**One loop, one review, one output.** A cycle is reviewed once, by `runCycleReview`
(`_shared/client/cycleReview.ts`, called only from `start-client-cycle`): it judges the closed cycle's numbers
and proposes bets, and the claims layer holds what the client told us. The strategist does not review anything.
It reads that stored review and each channel's results (`post_metrics`, last 56 days), and writes one thing:
the new cycle's brief on `client_cycles.social_brief`, once per cycle (the write only fills an empty slot, so
a resumed cycle or a concurrent run keeps the first brief; `build-social-brief` needs `"rebuild": true` to
replace it). It does not read the client's rules and preferences: the caption step already injects those from
the claims layer, and the pillars were built from them, so reading them again would apply them twice.
The step is last in `start-client-cycle` and is in `PLAN_STEP_NAMES`, so an interrupted run resumes it and it
never takes time from scheduling or prospect discovery.

It has no switch of its own: it follows the review's setting (`admin_settings` `cycle_review`, per client).

| Setting | What the strategist does |
| --- | --- |
| off | nothing |
| shadow | builds and stores the brief; captions ignore it |
| live | `fill-scheduled-content` adds each channel's line to its caption prompts; the review setting is checked again when each caption is written, so switching the review off stops it at once. A slot reads the brief of its own cycle (`content_calendar.cycle_id`) |

The brief holds, per channel: a role, 2 or 3 themes (from the content pillars only), a format and an evidence
line written by code; the review's own social bets, copied as they are (the strategist writes none, and does
not repeat them in captions because in live mode they already shaped the pillars through `learned`); and a
**recommended** split of posts (`recommended_share`, `recommended_posts`, `basis.recommended_counts`; the
channel plan's split is what is scheduled, and the model is told never to describe post volume). The
recommendation is arithmetic, not a model (`channelShares`): each channel's average views pulled toward the
average of all channels, kept between 10% and 55%. Facebook reports reach, not views, so it is compared on
reach: an approximation, noted in the code.

What it never does:
- Write a channel split. The split belongs to the channel plan (`client_channel_plan`, saved by
  `save-channel-plan`, snapshotted per cycle by the scheduler). To apply a recommendation, save the plan
  through `save-channel-plan`; it reports whether the change applies now or next cycle.
- Add a bet, a claim or a review of its own, or write to any table except `client_cycles.social_brief`.
- Block planning: a failure in the step leaves the cycle without a brief and nothing else changes.

A model (playbook `social-strategist`) writes the wording; code rejects any figure not in the evidence and
falls back to a plain brief after two tries. Themes that stop being pillars mid-cycle (pillars can be
regenerated by `client-context-refresh`) are dropped from the caption line.

`client_cycles` rows are readable by the client's portal users, so the brief is too (the review's bets already
are); the fallback wording is written to be client-safe.

Dry run: `build-social-brief` with `{"client_id": "..."}` returns the brief and saves nothing; add
`"apply": true` to save it (refused when the review is off for that client). Audience size (followers) is not
used yet: Post for Me returns none for LinkedIn, Instagram, Facebook or X. Email has no strategist yet.

### Known limits

- Without app screens or a `ui_brief`, a caption about something that happens on a phone
  (check-ins, timers, alerts) gets a generic scene, not the product.
- The caption check reads the scene text, not the finished picture, so the model can still
  draw something that differs from its brief.
- Logos are used as the model sees fit: a tiny favicon logo gives a weak result and a large
  one can look oversized. There is no size cap yet.
- Ad images in the Batch API are new and have not run at volume. Check the first batches.

## Local development

Requirements: Node 20+, npm, and the Supabase CLI. Deno 2 is needed to type check edge functions.

```sh
npm ci
cp .env.example .env     # fill in the Supabase URL and publishable key
npm run dev
```

Scripts:

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | Type check |
| `npm run check:email-links` | Verifies links used in email templates |
| `npm run smoke:quick-analysis` | Smoke test for the quick analysis flow |

Edge function type check (same as CI):

```sh
cd supabase/functions
deno check $(find _shared -name "*.ts" | sort)
```

## Configuration

Frontend variables live in `.env` (see `.env.example`). Never put server secrets there.

Edge function secrets are set with the Supabase CLI:

```sh
supabase secrets set OPENAI_API_KEY=... RESEND_API_KEY=...
```

Main secrets: `OPENAI_API_KEY`, `GROQ_API_KEY`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`,
`ADMIN_PASSWORD`, `POSTFORME_API_KEY`, `PFM_WEBHOOK_SECRET`, `APOLLO_API_KEY`,
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `FACEBOOK_APP_ID/SECRET`,
`LINKEDIN_CLIENT_ID/SECRET`, `TWITTER_CLIENT_ID/SECRET`, `APP_URL`,
`CLIENT_PORTAL_URL`, `BRAND_RENDER_SECRET`. Search `Deno.env.get(` under
`supabase/functions` for the full list. `SUPABASE_SERVICE_ROLE_KEY` only ever exists
in the edge function environment.

`BRAND_RENDER_SECRET` must also be set as a Vercel env var with the same value.

## Deploying

- **Frontend and `api/`:** pushed to `main` deploys on Vercel. `vercel-build` bundles the report renderer first.
- **Migrations:** `supabase db push`, or apply through the Supabase MCP or dashboard.
- **Edge functions:** `supabase functions deploy <name> ...`. Do not pass `--no-verify-jwt`;
  `supabase/config.toml` sets JWT verification per function. A change to anything under
  `_shared/` needs every function that imports it to be redeployed.

## Conventions

- All AI calls go through `_shared/ai/ai.ts` (`callAI`, `callAIJson`, `callAIWithTools`). It handles
  retries, model fallback, run logging and strips em and en dashes from every output.
- Tier limits and feature gating live in `_shared/billing/tierPolicy.ts`.
- Client-facing copy must not invent claims; use `NO_FABRICATION_GUARDRAIL` for prompts built from client data.
- CI (`.github/workflows/ci.yml`) runs tsc, eslint, build and deno check.
