import { useEffect } from "react";

const SITE = "https://www.orangedoormarketing.com";

export interface SeoOptions {
  title: string;
  description: string;
  /** Path such as "/pricing". Defaults to the current pathname. */
  path?: string;
}

function setMeta(selector: string, attr: "name" | "property", key: string, value: string) {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", value);
}

/**
 * Per-route title, description, canonical and social tags. The site is a client-rendered SPA,
 * so without this every URL ships the homepage's tags. Googlebot executes JS and reads these.
 */
export function useSeo({ title: pageTitle, description, path }: SeoOptions) {
  // Other firms share our name, so every title ties the brand to its region.
  const title = /East Tennessee|, TN/.test(pageTitle) ? pageTitle : `${pageTitle}, East Tennessee`;
  // Effects don't run in the build-time render, so hand the values to src/prerender.tsx.
  if (typeof window === "undefined") {
    (globalThis as { __seo?: SeoOptions }).__seo = { title, description, path };
  }
  useEffect(() => {
    const url = SITE + (path ?? window.location.pathname).replace(/\/$/, "");
    document.title = title;
    setMeta('meta[name="description"]', "name", "description", description);
    setMeta('meta[property="og:title"]', "property", "og:title", title);
    setMeta('meta[property="og:description"]', "property", "og:description", description);
    setMeta('meta[property="og:url"]', "property", "og:url", url);
    setMeta('meta[name="twitter:title"]', "name", "twitter:title", title);
    setMeta('meta[name="twitter:description"]', "name", "twitter:description", description);
    let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "canonical";
      document.head.appendChild(link);
    }
    link.href = url || SITE;
  }, [title, description, path]);
}
