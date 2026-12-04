# `_shared/seo`

Everything the SEO audit and the free scans are built from. Pure logic lives here and is unit tested. Network calls and database writes stay in the edge functions (`seo-audit`, `seo-reaudit-scan`).

## How an audit flows

crawl pages (`crawler/`) -> read signals off each page (`seoSignals.ts`, `articleSignals.ts`) -> run checks (`seoChecks.ts`, `crawlHealth.ts`) -> score (`seoRubric.ts`) -> order the plan (`actionPlan.ts`) -> turn into the client's project (`seoProject.ts`)

## The catalog: start here

| File | What it is |
|---|---|
| `seoRubric.ts` | Every check in one table (`CHECKS`): category, severity, impact, effort, whether the WordPress plugin can apply it, whether it blocks indexing. Also the scoring and `RUBRIC_VERSION`. **Change a check's weight or add one here, and bump the version.** Scores only compare within a version. |
| `actionPlan.ts` | Orders findings into four buckets: fix first (blocks indexing), high impact, quick wins, long term. |

## Reading a page

| File | What it is |
|---|---|
| `seoSignals.ts` | Fetches a page and parses title, meta, headings, links, schema, speed into `PageSignals`. |
| `articleSignals.ts` | Publish and modified dates, named author, tag-manager detection. |
| `seoChecks.ts` | Per-page checks. Turns signals into findings. |
| `crawlHealth.ts` | Site-level checks: sitemap, redirects, duplicate titles, orphan pages. |
| `crawler/` | The resumable crawler (queue, fetcher, robots, sitemaps, SSRF guard, JS render, stores). |

## Writing and fixing

| File | What it is |
|---|---|
| `seoCopy.ts` | Lint for AI-drafted titles and meta descriptions: length, specific to one page, not repeated. The model call is in `seo-audit`. |
| `schemaMarkup.ts`, `llmsTxt.ts` | Generate the JSON-LD and `llms.txt` that the fixes apply. |
| `../playbooks/` | General writing craft for the model (separate folder, shared with social and email). |

## AI visibility

| File | What it is |
|---|---|
| `aiReadiness.ts` | Free score: crawlability, AI crawler access, `llms.txt`. |
| `robotsAccess.ts` | Which AI bots a `robots.txt` lets in. Search and retrieval bots count; training bots do not. |
| `aiVisibilityProbe.ts` | Live probe of what AI engines actually say about a client. |

## Free scans and gap analysis

| File | What it is |
|---|---|
| `scanScore.ts`, `websiteAudit.ts` | Quick Analysis on the marketing site. |
| `gapScore.ts` | The self-reported SYSTEM score from the Gap Analysis form. Not about SEO audits, lives here for history. |
| `frontLoaded.ts` | Social copy rule (first paragraph carries the message). Not SEO. It belongs under `../social/`; moving it means updating imports. |

## Tests

`*.test.ts` sit next to the code. `fixtures.test.ts` runs whole-page HTML from `fixtures/` through the real parse and check path. When a client reports a wrong finding, add a fixture and a row there first, then fix the check.

Run: `deno test --allow-read --allow-env --allow-net supabase/functions/_shared/seo`
