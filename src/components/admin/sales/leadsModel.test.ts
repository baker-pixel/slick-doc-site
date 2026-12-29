import { describe, expect, it } from "vitest";
import { buildLeads } from "./leadsModel";

const lead = (contact: Record<string, unknown>) =>
  buildLeads(
    { contacts: [{ id: "1", email: "a@b.com", created_at: "2026-10-27", ...contact }], gapAnalyses: [], pdfLeads: [], quickScanLeads: [] },
    { invitedEmails: new Set(), clientEmails: new Set() },
  )[0];

describe("contact form phone and website", () => {
  it("reads an old booking's phone out of website_url", () => {
    expect(lead({ website_url: "9512255607" })).toMatchObject({ phone: "9512255607", website: null });
  });

  it("reads a new booking's phone out of the note", () => {
    const l = lead({ website_url: null, marketing_challenge: "Preferred: October 29th, 2026 at 1:30 PM. Phone: 951.225.5607. Challenge: leads" });
    expect(l).toMatchObject({ phone: "951.225.5607", website: null });
  });

  it("keeps a real website", () => {
    expect(lead({ website_url: "marcus-levi.com" })).toMatchObject({ phone: null, website: "marcus-levi.com" });
  });
});