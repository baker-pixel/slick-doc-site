// A client mailbox that rejects its saved login is paused, so queued outreach is
// held instead of burning every lead's retries. The state lives on the smtp row's
// token_metadata: saving credentials in the portal replaces that object, and a
// successful test send clears it, so either one resumes sending.

export const AUTH_FAILURE_LIMIT = 3;

/** True for a rejected login, not for a bad recipient, a timeout or a network error. */
export function isMailboxAuthError(message: string): boolean {
  return /(^|\()\s*(530|534|535)\b|\b5\.7\.(8|9|139)\b|badcredentials|authentication (failed|unsuccessful)/i.test(message);
}

type Meta = Record<string, unknown>;

export function withAuthFailure(meta: Meta, error: string, now: string): Meta {
  const failures = Number(meta.auth_failures ?? 0) + 1;
  return {
    ...meta,
    auth_failures: failures,
    ...(failures >= AUTH_FAILURE_LIMIT ? { verified: false, paused_at: meta.paused_at ?? now, last_test_error: error } : {}),
  };
}

export function withoutAuthFailures(meta: Meta): Meta {
  const { auth_failures: _f, paused_at: _p, ...rest } = meta;
  return rest;
}

// deno-lint-ignore no-explicit-any
const smtpRow = (supabase: any, columns: string, clientId: string) =>
  supabase.from("client_oauth_tokens").select(columns).eq("client_id", clientId).eq("platform", "smtp").maybeSingle();

// deno-lint-ignore no-explicit-any
async function saveMeta(supabase: any, clientId: string, meta: Meta): Promise<void> {
  const { error } = await supabase.from("client_oauth_tokens")
    .update({ token_metadata: meta }).eq("client_id", clientId).eq("platform", "smtp");
  if (error) console.error(`Could not save mailbox state for client ${clientId}:`, error.message);
}

// deno-lint-ignore no-explicit-any
export async function recordAuthFailure(supabase: any, clientId: string, message: string) {
  const { data } = await smtpRow(supabase, "token_metadata", clientId);
  const before = (data?.token_metadata ?? {}) as Meta;
  const after = withAuthFailure(before, message, new Date().toISOString());
  await saveMeta(supabase, clientId, after);
  return { paused: !!after.paused_at, justPaused: !!after.paused_at && !before.paused_at };
}

// deno-lint-ignore no-explicit-any
export async function clearAuthFailures(supabase: any, clientId: string): Promise<void> {
  const { data } = await smtpRow(supabase, "token_metadata", clientId);
  if (data?.token_metadata) await saveMeta(supabase, clientId, withoutAuthFailures(data.token_metadata as Meta));
}