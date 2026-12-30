// Rules for a client changing a post they already approved (edit the caption,
// drop the image, move the date, or publish it now). Pure so the limits are
// unit-tested; the client-update-post function applies them.
import { isUsableCaption } from "../writer/captionGate.ts";

// Only direct-to-platform social posts. Email/blog calendar rows have their own
// flows and recipients, so a client can't reshape them from here.
export const CLIENT_EDITABLE_PLATFORMS = ["facebook", "instagram", "linkedin", "twitter"] as const;

// A row the publisher hasn't claimed yet. "processing"/"published" are off
// limits: the post is already on its way out or live.
export const CLIENT_EDITABLE_STATUSES = ["scheduled"] as const;

const MAX_CAPTION_CHARS = 5000;
const TWITTER_LIMIT = 280;
const MAX_DAYS_AHEAD = 366;

export type EditCheck = { ok: true; content: string } | { ok: false; error: string };

export function checkCaption(platform: string, raw: unknown): EditCheck {
  if (typeof raw !== "string") return { ok: false, error: "The caption is required." };
  const content = raw.replace(/\r\n/g, "\n").trim();
  if (!isUsableCaption(content)) return { ok: false, error: "The caption is too short to post." };
  if (content.length > MAX_CAPTION_CHARS) return { ok: false, error: "The caption is too long." };
  if (platform === "twitter" && content.length > TWITTER_LIMIT) {
    return { ok: false, error: `X posts can be at most ${TWITTER_LIMIT} characters (this is ${content.length}).` };
  }
  return { ok: true, content };
}

// Instagram can't publish without an image, so removing it would just queue a failure.
export function canRemoveImage(platform: string): boolean {
  return platform !== "instagram";
}

export type ScheduleCheck = { ok: true; iso: string } | { ok: false; error: string };

// A time in the past means "as soon as possible", which the publisher cron
// picks up on its next run -- so clamp to now rather than reject.
export function checkSchedule(raw: unknown, now: number = Date.now()): ScheduleCheck {
  if (typeof raw !== "string" || !raw) return { ok: false, error: "Pick a date and time." };
  const t = new Date(raw).getTime();
  if (Number.isNaN(t)) return { ok: false, error: "That date isn't valid." };
  if (t - now > MAX_DAYS_AHEAD * 86_400_000) return { ok: false, error: "Pick a date within the next year." };
  return { ok: true, iso: new Date(Math.max(t, now)).toISOString() };
}
