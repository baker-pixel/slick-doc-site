import { describe, it, expect, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { appliedProgress, appliedLabel } from "./seoAppliedFixes";

describe("appliedProgress", () => {
  it("returns null when nothing has been applied", () => {
    expect(appliedProgress("missing_llms_txt", ["https://a.com/"], [])).toBeNull();
  });

  it("treats llms.txt as a site-level fix, done once applied", () => {
    const p = appliedProgress("missing_llms_txt", ["https://a.com/"], [{ fixType: "wp_llms_txt", page: "https://a.com/" }]);
    expect(p).toEqual({ done: 1, total: 1 });
  });

  it("counts per page for page-level fixes and ignores other fix types", () => {
    const pages = ["https://a.com/x", "https://a.com/y", "https://a.com/z"];
    const applied = [
      { fixType: "wp_meta_description", page: "https://a.com/x/" },
      { fixType: "wp_meta_description", page: "https://www.a.com/y" },
      { fixType: "wp_meta_title", page: "https://a.com/z" },
    ];
    expect(appliedProgress("missing_meta_desc", pages, applied)).toEqual({ done: 2, total: 3 });
  });

  it("ignores applied pages that are not part of the finding", () => {
    expect(appliedProgress("missing_meta_desc", ["https://a.com/x"], [{ fixType: "wp_meta_description", page: "https://a.com/other" }])).toBeNull();
  });

  it("does not report anything for checks with no one-click fix", () => {
    expect(appliedProgress("multiple_h1", ["https://a.com/"], [{ fixType: "wp_meta_title", page: "https://a.com/" }])).toBeNull();
  });
});

describe("appliedLabel", () => {
  it("is short for a single item and shows progress for many", () => {
    expect(appliedLabel({ done: 1, total: 1 })).toBe("Applied · confirms on next audit");
    expect(appliedLabel({ done: 2, total: 5 })).toBe("Applied to 2 of 5 pages · confirms on next audit");
  });
});
