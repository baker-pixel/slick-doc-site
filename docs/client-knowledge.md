# Client knowledge

What we know about each client, how we came to know it, and what we learned cycle over cycle.

## Problem (as found 2026-12-07)

- Client memory is `client_accounts.context_profile`: one untyped JSON blob, ~30 keys, 9 of 16 clients populated.
- About 8 writers read it, merge in memory and write the whole object back. Concurrent writers lose each
  other's changes (measured: 100 of 200 keys survived two parallel writers).
- `refineClientContext` overwrites `whats_working` every run: no evidence, no history, no confidence.
- The cycle review (`_shared/client/cycleReview.ts`) appends plain-string `learned` lines to the cycle digest.
- `getClientContext` (`_shared/client/clientContext.ts`) has no callers; 47 files read `context_profile` directly.
- Learning signal is thin (350 content items, 8 rejections, 3 with reasons, across 16 clients). Do not over-fit.

## Model

A **claim** is one statement about a client with provenance: `kind` (fact, learning, preference, rule),
`subject`, `predicate`, `value`, `source_type` + `source_ref` + `quote`, `confidence`, `evidence_count`,
`status`, and a validity window. Claims are never deleted: they are superseded, rejected or expired.

| Rule | Where enforced |
| --- | --- |
| A website claim must carry its quote and page | table CHECK + `validateClaim` |
| A person's word (owner, client feedback) is active at once | `defaultStatus` |
| Anything inferred (website, agent) starts `proposed` and waits for a person | `defaultStatus` |
| A learning is only used once it has 2+ pieces of evidence | `isUsable` |
| Same wording (case/space-insensitive) confirms instead of duplicating | `record_client_claim` |
| A learning not reconfirmed for 3 cycles expires | `expire_stale_claims` |
| Changing `context_profile` is one atomic statement | `patch_context_profile` |

Entities (services, pages, topics, competitors) and edges come in step 2. `subject` is namespaced
(`service:roof-repair`) so claims can be attached to entities later without migrating them.

## Steps

1. **Foundation (this change).** `client_claims` + RPCs + `_shared/client/claims.ts`. Additive: nothing reads or
   writes claims yet, and `context_profile` is untouched.
2. **Adopt.** PARTLY BUILT 2026-12-07: cycle verdicts and client feedback write learnings (`cycleClaims.ts`); website findings are proposed as facts and the client's `verified_facts` / `never_say` are mirrored as active facts and rules (`profileClaims.ts`, run by the weekly refresh, each cycle rollover and after a profile build). Still open: routing the `context_profile` writers through `patchContextProfile`. Route the `context_profile` writers through `patchContextProfile`. Make `refineClientContext` and the
   cycle review record learnings as claims (evidence = bet / content ids). Project verified website claims from
   `company_profile_runs` as `proposed` facts. Call `expire_stale_claims` at cycle rollover.
3. **Read.** PARTLY BUILT: rules and preferences are injected into post-copy prompts (`fill-scheduled-content`) and every usable claim joins the planners' `learned`. Facts are not read from claims yet; they reach the generators through `context_profile.verified_facts`, which the claims mirror. One assembler: `usableClaims` + `claimsToPrompt` into the generation prompts, replacing the direct
   `context_profile` reads one engine at a time.
4. **Entities + edges** from the crawl (`site_pages`) and content, for coverage and dedupe questions. BUILT 2026-12-08 as a COMPUTE-ON-READ map, admin only (`knowledgeGraph.ts`, `client-knowledge-map`, Knowledge map card): services (Company Context) joined to the pages that cover them (title/address match, or a weaker 'possibly' tier) and the post topics about them, each edge carrying its matched words. Nothing is stored, so it cannot go stale; persist edges only if a reader needs them to be queryable. Matching is by shared words, not understanding, and a site with little text (one-page apps) is flagged `thin_site` so its page gaps are not trusted. Not built: competitors, claims as nodes, planners reading the gaps.
5. **Client-visible "what we know about you"** with accept / edit / delete.

## Non-goals

No graph database, no GraphRAG, no embeddings until retrieval over past examples needs them. No cross-client
retrieval, ever: every row is keyed by `client_account_id` and follows the same RLS as `site_pages`.
