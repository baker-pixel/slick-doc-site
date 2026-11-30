import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";

/**
 * Mobile-only bar that keeps the main conversion one tap away once the hero has scrolled off.
 * Hidden while the contact section or footer is on screen (they have their own CTAs), and
 * padded on the right so it never sits under the chat bubble (fixed bottom-6 right-6, 56px).
 */
export function StickyCta() {
  const [pastHero, setPastHero] = useState(false);
  const [nearEnd, setNearEnd] = useState(false);

  useEffect(() => {
    const onScroll = () => setPastHero(window.scrollY > 640);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const targets = ["contact"].map((id) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const footer = document.querySelector("footer");
    if (footer) targets.push(footer as HTMLElement);
    if (!targets.length) return;
    const visible = new Set<Element>();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => (e.isIntersecting ? visible.add(e.target) : visible.delete(e.target)));
      setNearEnd(visible.size > 0);
    });
    targets.forEach((t) => io.observe(t));
    return () => io.disconnect();
  }, []);

  const show = pastHero && !nearEnd;

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ y: 80, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 80, opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur pl-4 pr-24 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
          <Link
            to="/quick-analysis"
            className="flex h-12 w-full items-center justify-center gap-2 rounded-md bg-cta px-4 font-semibold text-white btn-glow active:bg-cta-hover"
          >
            Get Your Free Gap Analysis
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
