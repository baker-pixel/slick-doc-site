// send-client-notification interpolated the caller's title, description and details straight into
// email HTML. A portal user could therefore put their own markup (links, a fake form) into an email
// sent from the agency's address; for "agreement signed" that email goes to the admin. Everything the
// caller supplies is escaped for the HTML body, and the subject gets a single-line plain version.
import { cleanText, escapeHtml } from "../outreach/publicEmailGuard.ts";

export interface NotificationInput {
  title?: unknown;
  description?: unknown;
  details?: Record<string, unknown> | null;
}

export function notificationFields(body: NotificationInput) {
  const rawTitle = cleanText(body.title, 200);
  const details: Record<string, string> = {};
  for (const [k, v] of Object.entries(body.details ?? {})) details[k] = escapeHtml(cleanText(v, 200));
  return {
    /** For the subject line: one line, no markup handling needed. */
    rawTitle,
    /** For HTML bodies. */
    title: escapeHtml(rawTitle),
    description: body.description ? escapeHtml(cleanText(body.description, 2000)) : undefined,
    details,
  };
}
