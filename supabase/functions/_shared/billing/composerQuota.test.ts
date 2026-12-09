import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { composerLimit, composerPeriod, composerUsage, quotaMessage, reserveComposerUse, releaseComposerUse } from "./composerQuota.ts";

// Minimal in-memory stand-in for the composer_usage table.
function fakeDb() {
  const rows: { id: string; client_account_id: string; kind: string; created_at: string }[] = [];
  let n = 0;
  const sb = {
    rows,
    from(_t: string) {
      let filters: [string, unknown][] = [];
      let since = "";
      const q = {
        insert(v: { client_account_id: string; kind: string }) {
          const row = { id: `r${++n}`, ...v, created_at: new Date().toISOString() };
          rows.push(row);
          return { select: () => ({ single: async () => ({ data: { id: row.id }, error: null }) }) };
        },
        select() { return q; },
        eq(c: string, v: unknown) { filters.push([c, v]); return q; },
        gte(_c: string, v: string) { since = v; return q; },
        delete() { return { eq: async (_c: string, id: string) => { const i = rows.findIndex((r) => r.id === id); if (i >= 0) rows.splice(i, 1); return { error: null }; } }; },
        then(res: (v: unknown) => void) {
          const count = rows.filter((r) => filters.every(([c, v]) => (r as Record<string, unknown>)[c] === v) && r.created_at >= since).length;
          res({ count, error: null });
        },
      };
      return q;
    },
  };
  return sb;
}

const client = { id: "c1", tier: "foundation", created_at: new Date(Date.now() - 5 * 86400000).toISOString() };

Deno.test("limits follow the plan, unknown tier falls back to foundation", () => {
  assertEquals(composerLimit("foundation", "text"), 20);
  assertEquals(composerLimit("growth", "image"), 30);
  assertEquals(composerLimit("transformation", "text"), 150);
  assertEquals(composerLimit(null, "image"), 8);
});

Deno.test("the period is the client's own 30-day cycle", () => {
  const anchor = new Date("2026-01-01T00:00:00Z");
  const { start, resetsAt } = composerPeriod(anchor, new Date("2026-02-05T00:00:00Z"));
  assertEquals(start.toISOString(), "2026-01-31T00:00:00.000Z");
  assertEquals(resetsAt.toISOString(), "2026-03-02T00:00:00.000Z");
});

Deno.test("uses are allowed up to the limit, then refused without consuming a slot", async () => {
  const sb = fakeDb();
  for (let i = 0; i < 8; i++) assert((await reserveComposerUse(sb, client, "image")).ok);
  const over = await reserveComposerUse(sb, client, "image");
  assertEquals(over.ok, false);
  assertEquals(over.quota.remaining, 0);
  assertEquals(sb.rows.length, 8); // the refused attempt's reservation was removed
  assertStringIncludes(quotaMessage(over.quota), "all 8 AI images");
});

Deno.test("text and image allowances are separate, and other clients are unaffected", async () => {
  const sb = fakeDb();
  for (let i = 0; i < 8; i++) await reserveComposerUse(sb, client, "image");
  assert((await reserveComposerUse(sb, client, "text")).ok);
  assert((await reserveComposerUse(sb, { ...client, id: "c2" }, "image")).ok);
});

Deno.test("releasing a failed generation gives the use back", async () => {
  const sb = fakeDb();
  const r = await reserveComposerUse(sb, client, "text");
  assert(r.ok);
  if (r.ok) await releaseComposerUse(sb, r.id);
  const u = await composerUsage(sb, client);
  assertEquals(u.text.used, 0);
  assertEquals(u.text.limit, 20);
});
