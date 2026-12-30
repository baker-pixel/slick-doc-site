/**
 * GA4 for the public marketing site. Does nothing until VITE_GA4_ID is set.
 *
 * Report, dashboard and resume URLs carry private tokens, so page views are sent by hand with a
 * cleaned URL. In GA4 > Data streams > Enhanced measurement, turn OFF "Page changes based on
 * browser history events", or GA also records the raw URL (and counts each view twice).
 */
import { BOOKING_URL } from "@/lib/booking";

const ID = import.meta.env.VITE_GA4_ID as string | undefined;
const KEEP_PARAMS = /^(utm_|gclid$|fbclid$)/;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function cleanUrl(raw: string): string {
  const url = new URL(raw);
  url.pathname = url.pathname.replace(/^\/(quick-report|report|dashboard)\/.+/, "/$1");
  for (const key of [...url.searchParams.keys()]) {
    if (!KEEP_PARAMS.test(key)) url.searchParams.delete(key);
  }
  url.hash = "";
  return url.toString();
}

export function initAnalytics() {
  if (!ID || window.gtag) return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () {
    // gtag.js only reads the `arguments` object, not an array.
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", ID, { send_page_view: false });

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${ID}`;
  document.head.appendChild(script);

  document.addEventListener("click", (e) => {
    if ((e.target as Element).closest?.(`a[href^="${BOOKING_URL}"]`)) track("booking_click");
  });
}

export function track(event: string, params: Record<string, string> = {}) {
  if (!window.gtag) return;
  window.gtag("event", event, {
    ...params,
    page_location: cleanUrl(window.location.href),
    ...(document.referrer && { page_referrer: cleanUrl(document.referrer) }),
  });
}

export function trackPageView() {
  // Keeps GA's own automatic events (scroll, outbound click) on the cleaned URL too.
  window.gtag?.("set", { page_location: cleanUrl(window.location.href) });
  track("page_view");
}
