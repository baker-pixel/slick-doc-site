import { setAdminUnauthorizedHandler } from "@/lib/admin-api";
import { toast } from "@/hooks/use-toast";
import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from "react";

interface AdminAuthContextType {
  adminPassword: string;
  isAuthenticated: boolean;
  login: (password: string) => void;
  logout: () => void;
}

const AdminAuthContext = createContext<AdminAuthContextType | null>(null);

const SESSION_FLAG_KEY = "admin_authenticated";
const LAST_ACTIVITY_KEY = "admin_last_activity";
const SESSION_PASSWORD_KEY = "admin_session_pw";
const INACTIVITY_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2 hours

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [adminPassword, setAdminPassword] = useState(() =>
    localStorage.getItem(SESSION_PASSWORD_KEY) || ""
  );
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    const flag = localStorage.getItem(SESSION_FLAG_KEY) === "true";
    if (!flag) return false;
    const lastActivity = parseInt(localStorage.getItem(LAST_ACTIVITY_KEY) || "0", 10);
    if (!lastActivity || Date.now() - lastActivity > INACTIVITY_TIMEOUT_MS) {
      localStorage.removeItem(SESSION_FLAG_KEY);
      localStorage.removeItem(LAST_ACTIVITY_KEY);
      localStorage.removeItem(SESSION_PASSWORD_KEY);
      return false;
    }
    return !!localStorage.getItem(SESSION_PASSWORD_KEY);
  });
  const logoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const logout = useCallback(() => {
    setAdminPassword("");
    setIsAuthenticated(false);
    localStorage.removeItem(SESSION_FLAG_KEY);
    localStorage.removeItem(LAST_ACTIVITY_KEY);
    localStorage.removeItem(SESSION_PASSWORD_KEY);
    localStorage.removeItem("admin_password");
    sessionStorage.removeItem("admin_session_password"); // legacy keys
    if (logoutTimerRef.current) clearTimeout(logoutTimerRef.current);
  }, []);

  const resetInactivityTimer = useCallback(() => {
    if (!isAuthenticated) return;
    localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
    if (logoutTimerRef.current) clearTimeout(logoutTimerRef.current);
    logoutTimerRef.current = setTimeout(logout, INACTIVITY_TIMEOUT_MS);
  }, [isAuthenticated, logout]);

  // Server rejected our stored credentials mid-session: sign out once, with a
  // clear reason, rather than leaving a dashboard where every call fails.
  const endedRef = useRef(false);
  useEffect(() => {
    setAdminUnauthorizedHandler(() => {
      if (endedRef.current || !localStorage.getItem(SESSION_FLAG_KEY)) return;
      endedRef.current = true;
      logout();
      toast({
        title: "Please sign in again",
        description: "Your admin session is no longer valid. This usually happens after the password is changed.",
        variant: "warning",
      });
    });
    return () => setAdminUnauthorizedHandler(null);
  }, [logout]);

  const login = useCallback((password: string) => {
    endedRef.current = false;
    setAdminPassword(password);
    setIsAuthenticated(true);
    localStorage.setItem(SESSION_FLAG_KEY, "true");
    localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString());
    localStorage.setItem(SESSION_PASSWORD_KEY, password);
  }, []);

  // Shared across tabs via localStorage: signing out in one tab signs out the rest.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === SESSION_FLAG_KEY && e.newValue !== "true") {
        setAdminPassword("");
        setIsAuthenticated(false);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // On mount, check if session has expired
  useEffect(() => {
    if (!isAuthenticated) return;
    const lastActivity = parseInt(localStorage.getItem(LAST_ACTIVITY_KEY) || "0", 10);
    if (lastActivity && Date.now() - lastActivity > INACTIVITY_TIMEOUT_MS) {
      logout();
      return;
    }
    resetInactivityTimer();
  }, [isAuthenticated, logout, resetInactivityTimer]);

  // Track user activity to reset timer
  useEffect(() => {
    if (!isAuthenticated) return;
    const events = ["mousedown", "keydown", "scroll", "touchstart"];
    const handler = () => resetInactivityTimer();
    events.forEach((e) => window.addEventListener(e, handler, { passive: true }));
    return () => {
      events.forEach((e) => window.removeEventListener(e, handler));
      if (logoutTimerRef.current) clearTimeout(logoutTimerRef.current);
    };
  }, [isAuthenticated, resetInactivityTimer]);

  return (
    <AdminAuthContext.Provider value={{ adminPassword, isAuthenticated, login, logout }}>
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth() {
  const context = useContext(AdminAuthContext);
  if (!context) {
    throw new Error("useAdminAuth must be used within AdminAuthProvider");
  }
  return context;
}
