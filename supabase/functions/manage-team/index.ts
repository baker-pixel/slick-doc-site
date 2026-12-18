import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handleOptions, jsonResponse, errorResponse } from "../_shared/core/http.ts";

// Team management for a client portal account (several users, one primary).
// Runs with the service role but acts only after proving, from the caller's
// verified JWT, that they belong to the client -- and, for anything that
// changes the team, that they are its PRIMARY user. The browser never writes
// client_portal_users / client_invitations directly (see 20260930120000).
//
// Body: { action, ...params }
//   list                                    -> { me, members, invitations }
//   invite { email, firstName?, lastName? } -> primary only
//   revoke_invite { invitationId }          -> primary only
//   remove { userId }                       -> primary only (never the primary)
//   make_primary { userId }                 -> primary only
const MAX_TEAM_SIZE = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!bearer) return errorResponse("Unauthorized", 401);
    const { data: userData, error: userErr } = await supabase.auth.getUser(bearer);
    const user = userData?.user;
    if (userErr || !user) return errorResponse("Unauthorized", 401);

    const { data: me } = await supabase
      .from("client_portal_users")
      .select("id, user_id, client_account_id, is_primary")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!me) return errorResponse("No portal access", 403);
    const clientId = me.client_account_id as string;

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "");

    if (action === "list") {
      const [{ data: rows }, { data: invites }] = await Promise.all([
        supabase.from("client_portal_users")
          .select("user_id, first_name, last_name, is_primary, last_login_at, created_at")
          .eq("client_account_id", clientId)
          .order("is_primary", { ascending: false }).order("created_at", { ascending: true }),
        supabase.from("client_invitations")
          .select("id, email, first_name, last_name, expires_at, created_at")
          .eq("client_account_id", clientId).is("accepted_at", null)
          .order("created_at", { ascending: false }),
      ]);
      // Emails live in auth.users, so look them up per member.
      const members = await Promise.all((rows ?? []).map(async (r) => {
        const { data } = await supabase.auth.admin.getUserById(r.user_id);
        return { ...r, email: data?.user?.email ?? null };
      }));
      return jsonResponse({ me: { user_id: me.user_id, is_primary: me.is_primary }, members, invitations: invites ?? [] });
    }

    if (!me.is_primary) return errorResponse("Only the primary user can manage the team", 403);

    if (action === "invite") {
      const email = String(body?.email ?? "").trim().toLowerCase();
      if (!EMAIL_RE.test(email) || email.length > 254) return errorResponse("Enter a valid email address", 400);
      const firstName = String(body?.firstName ?? "").trim().slice(0, 80) || null;
      const lastName = String(body?.lastName ?? "").trim().slice(0, 80) || null;

      const { data: members } = await supabase.from("client_portal_users").select("user_id").eq("client_account_id", clientId);
      const { count: openCount } = await supabase.from("client_invitations")
        .select("id", { count: "exact", head: true })
        .eq("client_account_id", clientId).is("accepted_at", null).gt("expires_at", new Date().toISOString());
      if ((members?.length ?? 0) + (openCount ?? 0) >= MAX_TEAM_SIZE) {
        return errorResponse(`A team can have up to ${MAX_TEAM_SIZE} people`, 400);
      }

      for (const m of members ?? []) {
        const { data } = await supabase.auth.admin.getUserById(m.user_id);
        if (data?.user?.email?.toLowerCase() === email) return errorResponse("That person is already on your team", 409);
      }

      // Re-inviting someone with an open invite refreshes it instead of stacking duplicates.
      const { data: existing } = await supabase.from("client_invitations")
        .select("id").eq("client_account_id", clientId).ilike("email", escapeLike(email))
        .is("accepted_at", null).limit(1).maybeSingle();
      let invite: { id: string; token: string };
      if (existing) {
        const { data, error } = await supabase.from("client_invitations")
          .update({ expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), first_name: firstName, last_name: lastName })
          .eq("id", existing.id).select("id, token").single();
        if (error) throw error;
        invite = data;
      } else {
        const { data, error } = await supabase.from("client_invitations")
          .insert({ client_account_id: clientId, email, first_name: firstName, last_name: lastName, invited_by: user.email ?? "primary user" })
          .select("id, token").single();
        if (error) throw error;
        invite = data;
      }

      const { data: account } = await supabase.from("client_accounts").select("business_name").eq("id", clientId).maybeSingle();
      const { error: sendErr } = await supabase.functions.invoke("send-client-invite", {
        body: {
          invitationId: invite.id, email, firstName: firstName ?? undefined,
          businessName: account?.business_name ?? "your company", token: invite.token,
          portalOrigin: req.headers.get("origin") ?? undefined,
        },
      });
      if (sendErr) return errorResponse("The invitation was saved but the email couldn't be sent. Try again.", 502);
      return jsonResponse({ success: true });
    }

    if (action === "revoke_invite") {
      const { error } = await supabase.from("client_invitations").delete()
        .eq("id", String(body?.invitationId ?? "")).eq("client_account_id", clientId).is("accepted_at", null);
      if (error) throw error;
      return jsonResponse({ success: true });
    }

    if (action === "remove") {
      const userId = String(body?.userId ?? "");
      if (userId === me.user_id) return errorResponse("Make someone else the primary user before leaving the account", 400);
      const { error } = await supabase.from("client_portal_users").delete()
        .eq("user_id", userId).eq("client_account_id", clientId).eq("is_primary", false);
      if (error) throw error;
      return jsonResponse({ success: true });
    }

    if (action === "make_primary") {
      const { error } = await supabase.rpc("set_primary_portal_user", {
        p_client_account_id: clientId, p_user_id: String(body?.userId ?? ""),
      });
      if (error) return errorResponse(error.message, 400);
      return jsonResponse({ success: true });
    }

    return errorResponse("Unknown action", 400);
  } catch (err) {
    console.error("manage-team failed:", err);
    return errorResponse(err);
  }
});
