// "Applied, waiting for re-audit" status for SEO findings.
//
// An SEO audit is a snapshot. Applying a fix writes to the client's WordPress site but does not edit the
// audit, so the finding stays "required" until the next audit runs. To avoid that looking like the fix failed,
// every successful apply is already written to activity_feed (type seo_fix_applied, metadata.fixType/page).
// This reads those rows and matches them to findings made BEFORE the apply.

import { supabase } from "@/integrations/supabase/client";

/** The fix type each applyable check is resolved by (mirrors seoRubric wp_applyable checks). */
export const CHECK_FIX_TYPE: Record<string, string> = {
  missing_title: "wp_meta_title",
  title_too_short: "wp_meta_title",
  title_too_long: "wp_meta_title",
  missing_meta_desc: "wp_meta_description",
  meta_desc_length: "wp_meta_description",
  images_missing_alt: "wp_image_alt",
  missing_canonical: "wp_canonical",
  missing_schema: "wp_schema_jsonld",
  missing_faq_schema: "wp_faq_jsonld",
  missing_llms_txt: "wp_llms_txt",
};

/** One fix covers the whole site, so any apply of that type resolves the finding. */
const SITE_LEVEL_FIX_TYPES = new Set(["wp_llms_txt", "wp_schema_jsonld"]);

export interface AppliedFix { fixType: string; page: string | null }

const norm = (u: string | null | undefined) => (u ?? "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "").toLowerCase();

export interface AppliedProgress { done: number; total: number }

/**
 * How much of a finding has been applied since its audit, or null when nothing has.
 * `pages` are the finding's affected pages. Site-level fixes count as fully done.
 */
export function appliedProgress(checkId: string, pages: string[], applied: AppliedFix[]): AppliedProgress | null {
  const fixType = CHECK_FIX_TYPE[checkId];
  if (!fixType) return null;
  const mine = applied.filter((a) => a.fixType === fixType);
  if (mine.length === 0) return null;
  if (SITE_LEVEL_FIX_TYPES.has(fixType)) return { done: 1, total: 1 };
  const affected = new Set(pages.map(norm));
  const done = new Set(mine.map((a) => norm(a.page)).filter((p) => affected.has(p)));
  if (done.size === 0) return null;
  return { done: done.size, total: Math.max(affected.size, done.size) };
}

/** Fixes applied to this client's site after the given audit was created. */
export async function loadAppliedFixes(clientId: string, since: string): Promise<AppliedFix[]> {
  const { data } = await supabase
    .from("activity_feed")
    .select("metadata")
    .eq("client_account_id", clientId)
    .eq("activity_type", "seo_fix_applied")
    .gt("created_at", since)
    .limit(500);
  return (data ?? [])
    .map((r) => {
      const m = (r.metadata ?? {}) as Record<string, unknown>;
      return { fixType: String(m.fixType ?? ""), page: typeof m.page === "string" ? m.page : null };
    })
    .filter((a) => a.fixType);
}

/** Short label for a badge. */
export function appliedLabel(p: AppliedProgress): string {
  return p.total <= 1 ? "Applied · confirms on next audit" : `Applied to ${p.done} of ${p.total} pages · confirms on next audit`;
}
