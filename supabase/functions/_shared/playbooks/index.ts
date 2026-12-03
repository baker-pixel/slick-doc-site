// Playbooks: short markdown briefs for what good output looks like, one per capability.
// They carry general craft only. Per-client facts (verified facts, never-say, positioning)
// stay in the client profile, and anything that can be checked in code stays a tested lint
// next to the feature (e.g. findOutreachViolations). Add a playbook by dropping a .md here
// and running build.ts.
import { PLAYBOOKS } from "./generated.ts";

export type PlaybookName = keyof typeof PLAYBOOKS;

export function playbook(name: PlaybookName): string {
  return PLAYBOOKS[name].body;
}

export function playbookVersion(name: PlaybookName): number {
  return PLAYBOOKS[name].version;
}
