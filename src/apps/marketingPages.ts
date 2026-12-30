import type { ComponentType } from "react";

type Loader = () => Promise<{ default: ComponentType }>;

/** Public pages that are rendered to static HTML at build time and listed in the sitemap. */
export const pages: Record<string, Loader> = {
  "/": () => import("@/pages/marketing/Index"),
  "/about": () => import("@/pages/marketing/AboutUs"),
  "/system": () => import("@/pages/marketing/System"),
  "/pricing": () => import("@/pages/marketing/Pricing"),
  "/pricing/foundation": () => import("@/pages/marketing/TierFoundation"),
  "/pricing/growth": () => import("@/pages/marketing/TierGrowth"),
  "/pricing/transformation": () => import("@/pages/marketing/TierTransformation"),
  "/digital-marketing-knoxville-tn": () => import("@/pages/marketing/LocationPage"),
  "/digital-marketing-maryville-tn": () => import("@/pages/marketing/LocationPage"),
  "/digital-marketing-oak-ridge-tn": () => import("@/pages/marketing/LocationPage"),
  "/schedule": () => import("@/pages/marketing/ScheduleCall"),
  "/quick-analysis": () => import("@/pages/marketing/QuickAnalysis"),
  "/gap-analysis": () => import("@/pages/marketing/GapAnalysis"),
  "/privacy-policy": () => import("@/pages/marketing/PrivacyPolicy"),
  "/terms-of-service": () => import("@/pages/marketing/TermsOfService"),
};
