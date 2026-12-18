import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CollapsibleCard } from "./CollapsibleCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/hooks/use-toast";
import { Loader2, Users, UserPlus, Crown, X } from "lucide-react";

interface Member {
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  is_primary: boolean;
  last_login_at: string | null;
}
interface PendingInvite {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  expires_at: string;
}
interface TeamData {
  me: { user_id: string; is_primary: boolean };
  members: Member[];
  invitations: PendingInvite[];
}

async function callTeam(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("manage-team", { body });
  if (error) {
    // 4xx bodies carry a readable { error }; FunctionsHttpError keeps them in `context`.
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try {
        const b = await ctx.json();
        if (b?.error) throw new Error(b.error);
      } catch (e) {
        if (e instanceof Error && e.message !== error.message) throw e;
      }
    }
    throw error;
  }
  return data;
}

const nameOf = (m: { first_name: string | null; last_name: string | null; email: string | null }) =>
  [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || "Team member";

/** Everyone who can sign in to this company's portal. The primary user manages the list. */
export function TeamCard({ readOnly = false }: { readOnly?: boolean }) {
  const [team, setTeam] = useState<TeamData | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");

  const load = useCallback(async () => {
    try {
      setTeam(await callTeam({ action: "list" }));
      setError(false);
    } catch (e) {
      console.error("Team load failed:", e);
      setError(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = async (key: string, body: Record<string, unknown>, success: string) => {
    setBusy(key);
    try {
      await callTeam(body);
      toast({ title: success });
      await load();
      return true;
    } catch (e) {
      toast({ title: "That didn't work", description: e instanceof Error ? e.message : "Please try again.", variant: "destructive" });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const isPrimary = !!team?.me.is_primary && !readOnly;

  const invite = async () => {
    if (!email.trim()) return;
    if (await run("invite", { action: "invite", email, firstName }, "Invitation sent")) {
      setEmail("");
      setFirstName("");
    }
  };

  return (
    <CollapsibleCard
      icon={<Users className="h-5 w-5 text-primary" />}
      title="Team"
      description="Everyone here signs in to the same company workspace. The primary user manages who has access."
    >
      {!team && !error && <Skeleton className="h-24 w-full" />}
      {error && <p className="text-sm text-destructive">Couldn't load your team. Please refresh to try again.</p>}
      {team && (
        <div className="space-y-5">
          <ul className="divide-y rounded-lg border">
            {team.members.map((m) => (
              <li key={m.user_id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">
                    {nameOf(m)} {m.user_id === team.me.user_id && <span className="text-muted-foreground font-normal">(you)</span>}
                  </p>
                  {m.email && <p className="text-xs text-muted-foreground truncate">{m.email}</p>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Badge variant={m.is_primary ? "default" : "secondary"} className="gap-1">
                    {m.is_primary && <Crown className="h-3 w-3" />}
                    {m.is_primary ? "Primary" : "Secondary"}
                  </Badge>
                  {isPrimary && !m.is_primary && (
                    <>
                      <Button
                        size="sm" variant="outline" disabled={!!busy}
                        onClick={() => {
                          if (window.confirm(`Make ${nameOf(m)} the primary user? You will become a secondary user.`)) {
                            run(`p-${m.user_id}`, { action: "make_primary", userId: m.user_id }, "Primary user changed");
                          }
                        }}
                      >
                        {busy === `p-${m.user_id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : "Make primary"}
                      </Button>
                      <Button
                        size="sm" variant="ghost" disabled={!!busy}
                        onClick={() => {
                          if (window.confirm(`Remove ${nameOf(m)}? They will lose access to this workspace.`)) {
                            run(`r-${m.user_id}`, { action: "remove", userId: m.user_id }, "Team member removed");
                          }
                        }}
                      >
                        Remove
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
            {team.invitations.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 p-3 bg-muted/30">
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{i.email}</p>
                  <p className="text-xs text-muted-foreground">Invitation pending</p>
                </div>
                {isPrimary && (
                  <Button
                    size="sm" variant="ghost" disabled={!!busy} aria-label={`Cancel invitation for ${i.email}`}
                    onClick={() => run(`i-${i.id}`, { action: "revoke_invite", invitationId: i.id }, "Invitation cancelled")}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>

          {isPrimary ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">Invite a teammate</p>
              <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
                <Input placeholder="First name" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                <Input
                  type="email" placeholder="teammate@company.com" value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") invite(); }}
                />
                <Button onClick={invite} disabled={!!busy || !email.trim()} className="gap-2">
                  {busy === "invite" ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                  Invite
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">They'll get an email to set up their own login. Invitations last 7 days.</p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Ask your primary user to add or remove teammates.</p>
          )}
        </div>
      )}
    </CollapsibleCard>
  );
}
