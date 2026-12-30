import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isMailboxAuthError, withAuthFailure, withoutAuthFailures } from "./mailboxHealth.ts";

const wrapped = (e: string) => `Outreach not sent: client SMTP send failed (${e}); shared sender is disabled for outreach`;

Deno.test("rejected logins are recognised, other failures are not", () => {
  for (const e of ["535: 5.7.8 Username and Password not accepted", "534: 5.7.9 Application-specific password required", "535 5.7.139 Authentication unsuccessful"]) {
    assertEquals(isMailboxAuthError(e), true, e);
    assertEquals(isMailboxAuthError(wrapped(e)), true, e);
  }
  for (const e of ["SMTP send timed out after 15s", "550: 5.1.1 No such user", "421: try again later, ref 53512"]) {
    assertEquals(isMailboxAuthError(wrapped(e)), false, e);
  }
});

Deno.test("pauses on the third failure and keeps the first pause time", () => {
  let meta: Record<string, unknown> = { host: "h", verified: true };
  meta = withAuthFailure(meta, "535", "t1");
  meta = withAuthFailure(meta, "535", "t2");
  assertEquals(meta.paused_at, undefined);
  meta = withAuthFailure(meta, "535", "t3");
  assertEquals([meta.paused_at, meta.verified], ["t3", false]);
  assertEquals(withAuthFailure(meta, "535", "t4").paused_at, "t3");
  const cleared = withoutAuthFailures(meta);
  assertEquals([cleared.paused_at, cleared.auth_failures, cleared.host], [undefined, undefined, "h"]);
});
