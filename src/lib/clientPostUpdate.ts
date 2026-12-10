import { supabase } from "@/integrations/supabase/client";
import { getEdgeErrorMessage, friendlyEdgeMessage } from "@/lib/edge-error";

export type PostUpdate =
  | { action: "edit"; content?: string; removeImage?: boolean }
  | { action: "reschedule"; scheduledFor: string }
  | { action: "post_now" };

// Changes an already-approved, not-yet-sent social post via client-update-post
// (content_calendar has no client write policy). Throws an Error whose message
// is safe to show the client.
export async function updateClientPost(calendarId: string, update: PostUpdate): Promise<void> {
  const body: Record<string, unknown> = { calendar_id: calendarId, action: update.action };
  if (update.action === "edit") {
    if (update.content !== undefined) body.content = update.content;
    if (update.removeImage) body.remove_image = true;
  }
  if (update.action === "reschedule") body.scheduled_for = update.scheduledFor;

  const { data, error } = await supabase.functions.invoke("client-update-post", { body });
  if (error || data?.error || data?.success === false) {
    const msg = await getEdgeErrorMessage(error, data);
    throw new Error(msg ? friendlyEdgeMessage(msg) : "Something went wrong. Please try again.");
  }
}
