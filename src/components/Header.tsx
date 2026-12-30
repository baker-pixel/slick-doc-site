import { BOOKING_URL } from "@/lib/booking";
import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Menu, X, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { BrandLogo } from "@/components/BrandLogo";
import { getClientPortalOrigin } from "@/lib/getPortalUrl";

const navLinks = [
  { href: "/about", label: "About", isRoute: true },
  { href: "/system", label: "The SYSTEM", isRoute: true },
  { href: "/pricing", label: "Pricing", isRoute: true },
  { href: BOOKING_URL, label: "Schedule Call", isRoute: false },
];

export function Header() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const location = useLocation();
  const isHomePage = location.pathname === "/";
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => setIsMenuOpen(false), [location.pathname]);

  useEffect(() => {
    if (!isMenuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setIsMenuOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isMenuOpen]);

  const portalAuthUrl = `${getClientPortalOrigin()}/portal/auth`;

  const handleNavClick = (href: string) => {
    if (!isHomePage && href.startsWith("#")) {
      window.location.href = "/" + href;
    }
  };

  return (
    <header
      className={cn(
        "fixed top-0 left-0 right-0 z-50 glass-effect border-b transition-shadow duration-300",
        scrolled ? "border-border shadow-md" : "border-border/40",
        // The open mobile menu must hide the page behind it.
        isMenuOpen && "bg-background"
      )}
    >
      <nav className="container-wide mx-auto px-4 md:px-8 py-3">
        <div className="flex items-center justify-between gap-8">
          {/* Logo */}
          <Link to="/" className="flex items-center gap-3 shrink-0">
            <BrandLogo className="h-9 sm:h-10 md:h-12" />
          </Link>

          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center gap-8">
            {navLinks.map((link) =>
              link.isRoute ? (
                <Link
                  key={link.href}
                  to={link.href}
                  aria-current={location.pathname === link.href ? "page" : undefined}
                  className={cn(
                    "relative py-1 font-medium transition-colors hover:text-foreground after:absolute after:inset-x-0 after:-bottom-0.5 after:h-0.5 after:origin-left after:rounded-full after:bg-primary after:transition-transform after:duration-300",
                    location.pathname === link.href
                      ? "text-foreground after:scale-x-100"
                      : "text-muted-foreground after:scale-x-0 hover:after:scale-x-100"
                  )}
                >
                  {link.label}
                </Link>
              ) : (
                <a
                  key={link.href}
                  href={isHomePage || link.href === BOOKING_URL ? link.href : "/" + link.href}
                  onClick={link.href === BOOKING_URL ? undefined : () => handleNavClick(link.href)}
                  className="text-muted-foreground hover:text-foreground transition-colors font-medium"
                >
                  {link.label}
                </a>
              )
            )}
            <a
              href={portalAuthUrl}
              className="text-muted-foreground hover:text-foreground transition-colors font-medium inline-flex items-center gap-1.5"
            >
              <LogIn size={16} />
              Sign In
            </a>
            <Link to="/quick-analysis">
              <Button className="bg-cta hover:bg-cta-hover text-white">
                Get Your Gap Analysis
              </Button>
            </Link>
          </div>

          {/* Mobile Menu Button */}
          <button
            className="md:hidden p-2 -mr-2 rounded-md"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label="Toggle menu"
            aria-expanded={isMenuOpen}
          >
            {isMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>

        {/* Mobile Navigation */}
        <AnimatePresence>
          {isMenuOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="md:hidden overflow-hidden"
            >
              <div className="flex flex-col gap-4 pt-6 pb-2">
                {navLinks.map((link) =>
                  link.isRoute ? (
                    <Link
                      key={link.href}
                      to={link.href}
                      className="text-muted-foreground hover:text-foreground transition-colors font-medium py-2"
                      onClick={() => setIsMenuOpen(false)}
                    >
                      {link.label}
                    </Link>
                  ) : (
                    <a
                      key={link.href}
                      href={isHomePage || link.href === BOOKING_URL ? link.href : "/" + link.href}
                      className="text-muted-foreground hover:text-foreground transition-colors font-medium py-2"
                      onClick={() => setIsMenuOpen(false)}
                    >
                      {link.label}
                    </a>
                  )
                )}
                <a
                  href={portalAuthUrl}
                  className="text-muted-foreground hover:text-foreground transition-colors font-medium py-2"
                  onClick={() => setIsMenuOpen(false)}
                >
                  Sign In
                </a>
                <Link
                  to="/signup"
                  className="text-muted-foreground hover:text-foreground transition-colors font-medium py-2"
                  onClick={() => setIsMenuOpen(false)}
                >
                  Sign Up
                </Link>
                <Link to="/quick-analysis" onClick={() => setIsMenuOpen(false)}>
                  <Button className="bg-cta hover:bg-cta-hover text-white w-full mt-2">
                    Get Your Gap Analysis
                  </Button>
                </Link>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </nav>
    </header>
  );
}
