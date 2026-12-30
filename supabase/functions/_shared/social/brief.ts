// The post brief: what one post is meant to do. Passed between roles and saved on the post
// (content_calendar.metadata.brief), so a result can be traced to the decision behind it.

export interface PostBrief {
  topic: string;
  /** Content pillar. */
  theme?: string;
  channel: string;
  /** Funnel stage. */
  goal?: string;
  audience: string;
  angle?: string;
  hook?: string;
  format?: string;
}

/** Builds a brief, leaving out what is not known. */
export function makeBrief(input: Partial<PostBrief> & { channel: string; audience: string }): PostBrief {
  const known = Object.fromEntries(Object.entries(input).filter(([, v]) => typeof v === "string" && v.trim()));
  return { ...known, topic: input.topic?.trim() || input.angle?.trim() || "", channel: input.channel, audience: input.audience };
}
