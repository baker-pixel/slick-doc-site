/**
 * Build-time render of the public pages, so crawlers that don't run JavaScript (most AI
 * crawlers) get each page's real text and meta tags. Used by scripts/prerender.mjs.
 */
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { pages } from "@/apps/marketingPages";
import { homeFaqs } from "@/lib/faqData";
import { pricingData } from "@/lib/pricingData";
import { BOOKING_URL } from "@/lib/booking";
import type { SeoOptions } from "@/hooks/useSeo";

export const routes = Object.keys(pages);
export { homeFaqs, pricingData, BOOKING_URL };

export async function render(path: string) {
  const { default: Page } = await pages[path]();
  const holder = globalThis as { __seo?: SeoOptions };
  holder.__seo = undefined;
  const html = renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <StaticRouter location={path}>
          <Page />
        </StaticRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { html, seo: holder.__seo as SeoOptions | undefined };
}
