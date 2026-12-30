import { describe, it, expect } from "vitest";
import { cleanUrl } from "./analytics";

describe("cleanUrl", () => {
  it("drops private tokens and keeps campaign params", () => {
    const site = "https://www.orangedoormarketing.com";
    expect(cleanUrl(`${site}/quick-report/secret`)).toBe(`${site}/quick-report`);
    expect(cleanUrl(`${site}/dashboard/secret`)).toBe(`${site}/dashboard`);
    expect(cleanUrl(`${site}/gap-analysis?resume=secret&utm_source=x#a`)).toBe(`${site}/gap-analysis?utm_source=x`);
  });
});
