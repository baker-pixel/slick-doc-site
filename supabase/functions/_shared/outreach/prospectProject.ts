// Prospect engine's client-facing "Project" row: one kind='prospect' "Lead Generation Plan" per client whose
// description carries the funnel counts. It backs the agent card (state, update requests, comments); the
// numbers themselves come from client_outreach_stats. No LLM, cheap enough to run after every discovery/drip run.

import { pipelineOnly } from "./campaignBoundary.ts";

export async function refreshProspectProject(supabase: any, clientId: string): Promise<void> {
  // The Lead Generation Plan tracks the always-on agent's pipeline. Campaign
  // uploads are counted per campaign, so they must not inflate these numbers.
  const { data: prospects } = await pipelineOnly(
    supabase.from("prospects").select("status, drip_step").eq("client_id", clientId),
  );
  const rows: { status: string; drip_step: number | null }[] = prospects ?? [];

  const counts: Record<string, number> = {
    discovered: rows.length,
    contacted: rows.filter((p) => (p.drip_step ?? 0) >= 1).length,
    replied: rows.filter((p) => p.status === "replied").length,
    converted: rows.filter((p) => p.status === "converted").length,
  };

  const { data: existing } = await supabase
    .from("client_projects").select("id").eq("client_account_id", clientId).eq("kind", "prospect").maybeSingle();

  const description = `Outbound lead generation funnel: ${counts.discovered} discovered, ${counts.contacted} contacted, ${counts.replied} replied, ${counts.converted} converted.`;

  let projectId: string;
  if (existing) {
    projectId = existing.id;
    await supabase.from("client_projects").update({ description, updated_at: new Date().toISOString() }).eq("id", projectId);
  } else {
    const { data: created, error } = await supabase.from("client_projects").insert({
      client_account_id: clientId, kind: "prospect", name: "Lead Generation Plan",
      description, status: "in_progress",
      start_date: new Date().toISOString().slice(0, 10), progress_percentage: 0,
    }).select("id").single();
    if (error || !created) { console.error("refreshProspectProject: create failed", error?.message); return; }
    projectId = created.id;
  }

  // No stage milestones and no percentage any more: they only mirrored the counts above (a "progress" figure
  // that meant "stages with any activity"). The portal card shows the real numbers from client_outreach_stats,
  // and progress toward a target is a goal (docs/client-progress-redesign.md). The row stays: it backs the
  // agent card's state, update requests and comments.
  console.log(`refreshProspectProject client=${clientId} project=${projectId} discovered=${counts.discovered}`);
}
