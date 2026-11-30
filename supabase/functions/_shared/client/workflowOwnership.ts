// advance-workflow authorised a portal user against a client_id the CALLER supplied, then acted on a
// separate workflow_id the caller also supplied. A client of company A could pass A's id with company
// B's workflow id and unlock B's onboarding steps (which enqueue AI jobs on B's account). This checks
// that the workflow actually belongs to the client the caller was authorised for.

// deno-lint-ignore no-explicit-any
export async function workflowBelongsToClient(supabase: any, workflowId: string, clientId: string): Promise<boolean> {
  const { data } = await supabase.from("client_workflows").select("client_id").eq("id", workflowId).maybeSingle();
  return !!data && data.client_id === clientId;
}
