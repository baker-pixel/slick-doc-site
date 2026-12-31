import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { User, Session } from "@supabase/supabase-js";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { Eye, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setViewAsActive } from "@/lib/viewAsClient";
import { toast } from "@/hooks/use-toast";
import { SidebarProvider, SidebarTrigger, SidebarInset } from "@/components/ui/sidebar";
import { MailboxPausedBanner } from "@/components/client-portal/MailboxPausedBanner";
import { ClientPortalSidebar, type PortalTab, type BadgeCounts, type ClientTier } from "@/components/client-portal/ClientPortalSidebar";

import { usePortalPreferences } from "@/hooks/use-portal-preferences";
import { BillingBanner } from "@/components/client-portal/BillingBanner";
import { CycleCard } from "@/components/client-portal/CycleCard";

// Tab Components
import ClientProjectsTab from "@/components/client-portal/ClientProjectsTab";
import ClientContentApprovalTab from "@/components/client-portal/ClientContentApprovalTab";
import ClientAnalyticsTab from "@/components/client-portal/ClientAnalyticsTab";
import ClientInvoicesTab from "@/components/client-portal/ClientInvoicesTab";
import ClientBrandAssetsTab from "@/components/client-portal/ClientBrandAssetsTab";
import { ClientActivityTab } from "@/components/client-portal/ClientActivityTab";
import { ClientDeliverablesTab } from "@/components/client-portal/ClientDeliverablesTab";
import ClientNotificationsTab from "@/components/client-portal/ClientNotificationsTab";
import { ClientHelpTab } from "@/components/client-portal/ClientHelpTab";
import { ClientSettingsTab } from "@/components/client-portal/ClientSettingsTab";
import { SocialMediaTab } from "@/components/client-portal/SocialMediaTab";
import { ClientCalendarTab } from "@/components/client-portal/ClientCalendarTab";
import { ClientSeoTab } from "@/components/client-portal/ClientSeoTab";
import ClientProspectsTab from "@/components/client-portal/ClientProspectsTab";
import { TierGate } from "@/components/client-portal/TierGate";
import { OnboardingTour } from "@/components/client-portal/OnboardingTour";
import { ErrorBoundary } from "@/components/ErrorBoundary";

interface ClientPortalUser {
  id: string;
  user_id: string;
  client_account_id: string;
  first_name: string | null;
  last_name: string | null;
}

interface ClientAccount {
  id: string;
  business_name: string;
  email: string;
  tier: string;
}

const tabTitles: Record<PortalTab, string> = {
  activity: "Home",
  notifications: "Wins & Updates",
  projects: "Your Agents",
  approvals: "Content Approvals",
  deliverables: "Deliverables",
  brand: "Brand Assets",
  social: "Social & Accounts",
  prospects: "Lead Outreach",
  analytics: "Analytics",
  invoices: "Invoices",
  help: "Help & Guide",
  settings: "Settings",
  calendar: "Content Calendar",
  seo: "SEO Health",
};

// A saved landing page can name a tab that no longer exists (the old Messages / Meetings tabs):
// fall back to Home instead of rendering nothing.
const validLandingTab = (saved: string | null | undefined): PortalTab =>
  saved && saved in tabTitles ? (saved as PortalTab) : "activity";

const tabDescriptions: Record<PortalTab, string> = {
  activity: "See recent activity on your account",
  notifications: "Celebrate your wins and stay updated",
  projects: "Meet the agents working on your marketing",
  approvals: "Review and approve content",
  deliverables: "Access your completed deliverables",
  brand: "Access your brand assets and guidelines",
  social: "Create, schedule, and manage social media posts with AI",
  prospects: "View the outreach pipeline Orange Door is running for your business",
  analytics: "View your performance metrics",
  invoices: "Manage billing and payments",
  help: "Learn how to use your portal",
  settings: "Customize your portal experience",
  calendar: "View your upcoming content schedule",
  seo: "Track your site's SEO health and apply AI-generated fixes",
};

/**
 * `viewAsClientId` puts the portal in admin "view as client" mode: it shows that
 * client's data under the admin's own session, skips the client sign-in lookup,
 * and (via lib/viewAsClient) refuses every write. Never set for a real client.
 */
export default function ClientPortal({ viewAsClientId }: { viewAsClientId?: string } = {}) {
  const viewAs = !!viewAsClientId;
  // Admin view starts read-only; the banner button lets the admin act for the client.
  const [editing, setEditing] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const intentionalSignOutRef = useRef(false);
  // Id of the user whose portal data is already on screen. Supabase re-emits SIGNED_IN
  // when the browser tab regains focus; without this, each one refetched and a transient
  // failure bounced a signed-in user to the login page for a couple of seconds.
  const loadedUserIdRef = useRef<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [shouldRedirect, setShouldRedirect] = useState(false);
  const [portalUser, setPortalUser] = useState<ClientPortalUser | null>(null);
  const [clientAccount, setClientAccount] = useState<ClientAccount | null>(null);
  
  const [badgeCounts, setBadgeCounts] = useState<BadgeCounts>({ notifications: 0, approvals: 0 });
  const [showTour, setShowTour] = useState(false);
  
  // Portal preferences hook
  const { preferences, updatePreferences, loading: preferencesLoading } = usePortalPreferences(viewAs ? portalUser?.user_id || undefined : user?.id);
  // Stripe sends people back to /portal?tab=invoices&checkout=success|cancelled.
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<PortalTab>(
    searchParams.get("tab") === "invoices" ? "invoices"
      : searchParams.get("tab") === "analytics" ? "analytics"
      : validLandingTab(preferences.default_landing_page),
  );
  // When navigating to social from the onboarding activity tab, open to Connected Accounts
  const [socialInitialTab, setSocialInitialTab] = useState<"composer" | "accounts">("accounts");

  // "Edit brand voice & facts" buttons (Brand Assets, Social, Approvals) land on
  // Settings with the Company Context card open. Any ordinary navigation clears it.
  const [focusCompanyContext, setFocusCompanyContext] = useState(false);
  // Calendar -> Approvals deep link: which approved post to open on arrival.
  const [focusApprovalId, setFocusApprovalId] = useState<string | null>(null);
  const clearFocusApproval = useCallback(() => setFocusApprovalId(null), []);

  const handleTabChange = (tab: PortalTab) => {
    if (tab === "social") setSocialInitialTab(isOnboardingComplete ? "composer" : "accounts");
    setFocusCompanyContext(false);
    setActiveTab(tab);
  };

  const openBrandVoice = () => {
    setFocusCompanyContext(true);
    setActiveTab("settings");
  };

  // Check if onboarding steps 1-5 are all completed
  const { data: isOnboardingComplete = false } = useQuery({
    queryKey: ["onboarding-complete", portalUser?.client_account_id],
    enabled: !!portalUser?.client_account_id,
    queryFn: async () => {
      // Check ANY workflow (not just active) — if none exist, onboarding hasn't started
      const { data: workflows } = await supabase
        .from("client_workflows")
        .select("id, status")
        .eq("client_id", portalUser!.client_account_id)
        .order("created_at", { ascending: false });

      if (!workflows || workflows.length === 0) {
        // No workflow at all — onboarding not started, keep gate active
        return false;
      }

      const wf = workflows.find((w) => w.status === "active") ?? workflows[0];

      const { data: steps } = await supabase
        .from("workflow_steps")
        .select("step_number, status, task_type")
        .eq("workflow_id", wf.id)
        .lte("step_number", 5)
        .order("step_number", { ascending: true });

      // Client-driven gates only -- same definition as the Home checklist
      // (ClientActivityTab) and workflowUnlock's onboarding_completed_at. The
      // automation step in this range (brand extraction) is not something the
      // client can finish, so it must not decide whether they're "onboarded".
      const clientSteps = (steps || []).filter((s) => s.task_type.startsWith("client_"));
      if (clientSteps.length === 0) return false;
      const allComplete = clientSteps.every((s) => s.status === "completed");

      // Stamp onboarded_at once when all 5 steps are done
      if (allComplete) {
        const { data: account } = await supabase
          .from("client_accounts")
          .select("onboarded_at")
          .eq("id", portalUser!.client_account_id)
          .maybeSingle();

        if ((!viewAs || editing) && account && account.onboarded_at === null) {
          await supabase
            .from("client_accounts")
            .update({ onboarded_at: new Date().toISOString() })
            .eq("id", portalUser!.client_account_id)
            .is("onboarded_at", null);
        }
      }

      return allComplete;
    },
  });

  // Update active tab when preferences load
  useEffect(() => {
    // A Stripe return (?tab=invoices) wins over the saved landing page.
    if (!preferencesLoading && preferences.default_landing_page && !["invoices", "analytics"].includes(searchParams.get("tab") ?? "")) {
      setActiveTab(preferences.default_landing_page);
    }
  }, [preferences.default_landing_page, preferencesLoading]);

  // Handle redirect in useEffect to avoid React warning
  useEffect(() => {
    if (shouldRedirect) {
      navigate("/portal/auth");
    }
  }, [shouldRedirect, navigate]);

  useEffect(() => {
    if (viewAs) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        navigate("/portal/auth");
        return;
      }

      // Only fetch portal data on events that change auth identity
      if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") return;

      setSession(session);
      setUser(session?.user ?? null);

      if (session?.user) {
        if (loadedUserIdRef.current === session.user.id) return; // already loaded, nothing to redo
        setTimeout(() => {
          fetchPortalUser(session.user.id);
        }, 0);
      } else {
        // Session ended (expiry, refresh failure, or remote revocation).
        // Tell the user why they're being bounced instead of failing silently.
        if (event === "SIGNED_OUT" && !intentionalSignOutRef.current) {
          toast({
            title: "Session ended",
            description: "Please sign in again to continue.",
          });
        }
        loadedUserIdRef.current = null;
        setLoading(false);
        setShouldRedirect(true);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // Session-expiry guard: when the user returns to the tab after being away
  // (laptop sleep, long idle), verify the session is still valid. Without this,
  // actions fail silently against a dead session until the next full reload.
  useEffect(() => {
    if (viewAs) return;
    let lastCheck = 0;
    const onFocus = async () => {
      const now = Date.now();
      if (now - lastCheck < 60_000) return; // at most once a minute
      lastCheck = now;
      const { data: { session: current } } = await supabase.auth.getSession();
      if (!current) {
        toast({
          title: "Session expired",
          description: "You've been signed out — please sign in again.",
        });
        setShouldRedirect(true);
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const loadBadgeCounts = async (clientAccountId: string) => {
    const [notifCount, approvalsCount] = await Promise.all([
      supabase
        .from("client_notifications")
        .select("*", { count: "exact", head: true })
        .eq("client_account_id", clientAccountId)
        .eq("is_read", false),
      supabase
        .from("content_approvals")
        .select("*", { count: "exact", head: true })
        .eq("client_account_id", clientAccountId)
        .eq("status", "pending"),
    ]);

    setBadgeCounts({
      notifications: notifCount.count || 0,
      approvals: approvalsCount.count || 0,
    });
  };

  // Admin "view as client": load the client's account and first portal user
  // (for their name and per-user data) instead of looking up the signed-in user.
  useEffect(() => {
    if (!viewAsClientId) return;
    setEditing(false);
    setViewAsActive(true); // before any tab mounts, so nothing can write
    let cancelled = false;
    (async () => {
      try {
        const [accountRes, puRes] = await Promise.all([
          supabase.from("client_accounts").select("id, business_name, email, tier").eq("id", viewAsClientId).maybeSingle(),
          supabase.from("client_portal_users").select("*").eq("client_account_id", viewAsClientId)
            .order("created_at", { ascending: true }).limit(1).maybeSingle(),
        ]);
        if (cancelled) return;
        if (accountRes.error || !accountRes.data) {
          toast({ title: "Client not found", description: "That client couldn't be loaded.", variant: "destructive" });
          return;
        }
        setClientAccount(accountRes.data);
        setPortalUser(puRes.data ?? {
          id: "view-as",
          user_id: "00000000-0000-0000-0000-000000000000", // no portal user yet: matches nothing
          client_account_id: accountRes.data.id,
          first_name: null,
          last_name: null,
        });
        await loadBadgeCounts(accountRes.data.id);
      } catch (error) {
        console.error("View-as load failed:", error);
        toast({ title: "Couldn't load this client", description: "Check your connection and try again.", variant: "destructive" });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      setViewAsActive(false);
    };
  }, [viewAsClientId]);

  const fetchPortalUser = async (userId: string) => {
    try {
      const { data: portalUserData, error: portalError } = await supabase
        .from("client_portal_users")
        .select("*")
        .eq("user_id", userId)
        .maybeSingle();

      if (portalError || !portalUserData) {
        console.error("Portal user lookup failed:", portalError?.message || "No portal user found");
        if (loadedUserIdRef.current) return; // background refetch blip: stay quiet, keep the page
        toast({
          title: "Portal Access Not Found",
          description: portalError?.code === "PGRST116"
            ? "Your account isn't linked to any client portal. If you were recently invited, try using the invite link from your email."
            : "We couldn't find your portal access. Please sign in using the invitation link from your email, or contact your account manager.",
          variant: "destructive",
        });
        if (loadedUserIdRef.current) return; // already signed in and loaded: keep the page, don't bounce to login
        setShouldRedirect(true);
        setLoading(false);
        return;
      }

      loadedUserIdRef.current = userId;
      setPortalUser(portalUserData);

      const { data: accountData, error: accountError } = await supabase
        .from("client_accounts")
        .select("id, business_name, email, tier")
        .eq("id", portalUserData.client_account_id)
        .single();

      if (!accountError && accountData) {
        setClientAccount(accountData);
      }

      await loadBadgeCounts(portalUserData.client_account_id);
      
      // Check if this is the user's first visit
      const welcomeKey = `portal_welcome_seen_${portalUserData.user_id}`;
      const hasSeenWelcome = localStorage.getItem(welcomeKey);
      if (!hasSeenWelcome) {
        setShowTour(true);
        localStorage.setItem(welcomeKey, "true");
      }
    } catch (error) {
      console.error("Error fetching portal user:", error);
      toast({
        title: "Connection Error",
        description: "We couldn't load your portal data. Please check your internet connection and try refreshing the page.",
        variant: "destructive",
      });
      if (!loadedUserIdRef.current) setShouldRedirect(true);
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    // Clear any in-flight OAuth attribution so a different client logging in
    // on this browser can't inherit it
    localStorage.removeItem("pfm_oauth_client_id");
    // The query cache is a module-level singleton (src/apps/ClientApp.tsx) that
    // survives this component unmounting, keyed by clientAccountId in most
    // places but not guaranteed everywhere -- wipe it so a different account
    // logging in on this browser/tab can't see stale data from this session.
    queryClient.clear();
    intentionalSignOutRef.current = true; // don't tell the user their session "ended" when they chose to leave
    await supabase.auth.signOut();
    // onAuthStateChange SIGNED_OUT fires → setShouldRedirect(true) → navigate("/portal/auth")
  };

  const exitViewAs = () => navigate("/admin");
  const toggleEditing = () => {
    setViewAsActive(editing);
    setEditing(!editing);
  };

  const clientName = portalUser 
    ? `${portalUser.first_name || ''} ${portalUser.last_name || ''}`.trim() || undefined
    : undefined;

  const tier = (clientAccount?.tier?.toLowerCase() as ClientTier) || "foundation";

  /**
   * Tier-to-feature mapping for soft gating:
   * Foundation: activity, projects, deliverables,
   *             analytics, calendar, notifications, invoices, help,
   *             settings, brand, social, approvals (all three required by onboarding
   *             steps -- "Verify Brand Assets", "Connect Social Accounts", "Approve Your
   *             First Content Draft" -- that every tier's workflow chain includes. Gating
   *             them behind Growth locked Foundation clients out of their own onboarding,
   *             and permanently out of reviewing/approving the content tierPolicy already
   *             generates for them post-onboarding.)
   * Growth / Transformation: no extra portal tabs beyond Foundation.
   */
  const gate = (
    requiredTier: ClientTier,
    featureName: string,
    featureDescription: string,
    content: React.ReactNode
  ) => (
    <TierGate
      clientTier={tier}
      requiredTier={requiredTier}
      featureName={featureName}
      featureDescription={featureDescription}
    >
      {content}
    </TierGate>
  );

  const renderContent = () => {
    if (!portalUser) return null;

    switch (activeTab) {
      case "activity":
        return (
          <div className="space-y-6">
            <CycleCard clientAccountId={portalUser.client_account_id} />
            <ClientActivityTab
              clientAccountId={portalUser.client_account_id}
              clientEmail={clientAccount?.email}
              firstName={portalUser.first_name}
              businessName={clientAccount?.business_name}
              userId={portalUser.user_id}
              onTabChange={(tab) => handleTabChange(tab as PortalTab)}
            />
          </div>
        );
      case "notifications":
        return <ClientNotificationsTab clientAccountId={portalUser.client_account_id} />;
      case "projects":
        return <ClientProjectsTab clientAccountId={portalUser.client_account_id} onNavigateToTab={handleTabChange} />;
      case "deliverables":
        return <ClientDeliverablesTab clientAccountId={portalUser.client_account_id} />;
      case "brand":
        return <ClientBrandAssetsTab clientAccountId={portalUser.client_account_id} onTabChange={(tab) => handleTabChange(tab as PortalTab)} onOpenBrandVoice={openBrandVoice} />;
      case "social":
        return <SocialMediaTab clientAccountId={portalUser.client_account_id} initialTab={socialInitialTab} onTabChange={(tab) => handleTabChange(tab as PortalTab)} onOpenBrandVoice={openBrandVoice} />;
      case "prospects":
        return <ClientProspectsTab clientAccountId={portalUser.client_account_id} />;
      case "calendar":
        return (
          <ClientCalendarTab
            clientAccountId={portalUser.client_account_id}
            clientTier={clientAccount?.tier}
            onManagePost={(approvalId) => { setFocusApprovalId(approvalId); handleTabChange("approvals"); }}
          />
        );
      case "analytics":
        return <ClientAnalyticsTab clientAccountId={portalUser.client_account_id} businessName={clientAccount?.business_name} onOpenTab={handleTabChange} />;
      case "seo":
        return <ClientSeoTab clientAccountId={portalUser.client_account_id} />;
      case "invoices":
        return <ClientInvoicesTab clientAccountId={portalUser.client_account_id} />;
      case "help":
        return <ClientHelpTab onStartTour={handleStartTour} onNavigate={(tab) => handleTabChange(tab as PortalTab)} />;
      case "settings":
        return (
          <ClientSettingsTab
            userId={portalUser.user_id}
            clientAccountId={portalUser.client_account_id}
            onPreferencesChange={updatePreferences}
            focusCompanyContext={focusCompanyContext}
            onNavigate={(tab) => handleTabChange(tab as PortalTab)}
          />
        );
      case "approvals":
        return <ClientContentApprovalTab clientAccountId={portalUser.client_account_id} onTabChange={(tab) => handleTabChange(tab as PortalTab)} onOpenBrandVoice={openBrandVoice} focusApprovalId={focusApprovalId} onFocusHandled={clearFocusApproval} />;
      default:
        return (
          <ClientActivityTab
            clientAccountId={portalUser.client_account_id}
            clientEmail={clientAccount?.email}
            firstName={portalUser.first_name}
            businessName={clientAccount?.business_name}
            userId={portalUser.user_id}
            onTabChange={(tab) => handleTabChange(tab as PortalTab)}
          />
        );
    }
  };

  const handleStartTour = () => {
    setShowTour(true);
  };

  const handleCloseTour = () => {
    setShowTour(false);
  };


  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-background to-muted/30">
        <div className="flex flex-col items-center gap-6">
          <div className="relative">
            <div className="h-16 w-16 rounded-2xl bg-gradient-to-br from-primary to-primary/80 flex items-center justify-center shadow-xl shadow-primary/20">
              <Sparkles className="h-8 w-8 text-primary-foreground animate-pulse" />
            </div>
            <div className="absolute inset-0 rounded-2xl bg-primary/20 animate-ping" />
          </div>
          <div className="text-center space-y-2">
            <p className="text-foreground font-semibold">Loading your dashboard</p>
            <p className="text-muted-foreground text-sm">Setting up your personalized experience...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!portalUser || (!user && !viewAs)) {
    return null; // Redirect is handled by useEffect
  }

  return (
    <>
      {viewAs && (
        <div className="sticky top-0 z-50 flex items-center gap-3 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm text-amber-900 dark:text-amber-100 backdrop-blur">
          <Eye className="h-4 w-4 shrink-0" />
          <span className="flex-1 min-w-0 truncate">
            Viewing <strong>{clientAccount?.business_name ?? "client"}</strong> as admin. {editing
              ? "Editing is on: what you do here changes their account for real."
              : "Read-only: nothing you click here changes their account."}
          </span>
          <Button size="sm" variant={editing ? "destructive" : "default"} onClick={toggleEditing} className="h-7 shrink-0">
            {editing ? "Stop editing" : "Make changes for client"}
          </Button>
          <Button size="sm" variant="outline" onClick={exitViewAs} className="h-7 shrink-0">Exit</Button>
        </div>
      )}

      {/* Interactive Onboarding Tour (shown automatically on first visit) */}
      <OnboardingTour
        active={showTour}
        onClose={handleCloseTour}
        onTabChange={handleTabChange}
      />

      {/* Roomier icon rail (default is 3rem) so 40px buttons and 20px icons fit comfortably. */}
      <SidebarProvider style={{ "--sidebar-width-icon": "4rem" } as React.CSSProperties}>
      <div className="min-h-screen flex w-full bg-gradient-to-br from-muted/20 via-background to-muted/30">
        <ClientPortalSidebar
          activeTab={activeTab}
          onTabChange={handleTabChange}
          clientName={clientName}
          businessName={clientAccount?.business_name}
          onSignOut={viewAs ? exitViewAs : handleSignOut}
          signOutLabel={viewAs ? "Exit client view" : undefined}
          badgeCounts={badgeCounts}
          hiddenTabs={preferences.hidden_tabs}
          clientTier={(clientAccount?.tier?.toLowerCase() as ClientTier) || "foundation"}
          isOnboardingComplete={isOnboardingComplete}
        />
        
        <SidebarInset className="flex-1 min-w-0">
          {/* Clean Header */}
          <header className="sticky top-0 z-10 border-b border-border/40 bg-background/80 backdrop-blur-xl">
            <div className="flex h-14 items-center gap-4 px-6">
              <SidebarTrigger />
              <h1 className="text-lg font-bold tracking-tight flex-1">{tabTitles[activeTab]}</h1>
            </div>
          </header>
          
          {/* Main Content */}
          <main className="flex-1 p-4 sm:p-6 lg:p-8">
            <div className="animate-fade-in max-w-7xl mx-auto">
              {portalUser && activeTab !== "invoices" && (
                <BillingBanner
                  clientAccountId={portalUser.client_account_id}
                  onOpenBilling={() => handleTabChange("invoices")}
                />
              )}
              {portalUser && (
                <MailboxPausedBanner key={activeTab} clientAccountId={portalUser.client_account_id} onFix={() => handleTabChange("prospects")} />
              )}
              <ErrorBoundary key={`${activeTab}-${editing}`} variant="inline">
                {renderContent()}
              </ErrorBoundary>
            </div>
          </main>
        </SidebarInset>
      </div>
      </SidebarProvider>
    </>
  );
}
