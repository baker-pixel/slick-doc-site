import { locationPath, locations } from "@/lib/locations";
import { Facebook, Instagram, Linkedin } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { BrandLogo } from "@/components/BrandLogo";

const socials = [
  { label: "Instagram", href: "https://www.instagram.com/orangedoormrk", Icon: Instagram },
  { label: "LinkedIn", href: "https://www.linkedin.com/company/orangedoormarketing/", Icon: Linkedin },
  { label: "Facebook", href: "https://www.facebook.com/orangedoormrk", Icon: Facebook },
];

export function Footer() {
  // Section anchors only exist on the homepage; from any other page they must
  // point at "/#section" or the click does nothing.
  const anchorBase = useLocation().pathname === "/" ? "" : "/";
  return (
    <footer className="bg-navy text-cream border-t border-border/10">
      <div className="container-wide mx-auto section-padding py-12">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          {/* Brand */}
          <div className="md:col-span-2">
            <Link to="/" className="flex items-center gap-3 mb-4">
              <BrandLogo tone="onDark" className="h-12" />
            </Link>
            <p className="text-cream/70 max-w-sm">
              East Tennessee&apos;s digital marketing consultancy built for small
              businesses. Predictable growth through our proven 6-Step SYSTEM.
            </p>
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
              {socials.map(({ label, href, Icon }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 py-2 text-cream/70 hover:text-primary transition-colors"
                >
                  <Icon size={18} /> {label}
                </a>
              ))}
            </div>
          </div>

          {/* Quick Links */}
          <div>
            <h4 className="font-semibold text-cream mb-4">Quick Links</h4>
            <ul>
              <li>
                <a
                  href={`${anchorBase}#about`}
                  className="inline-block py-2 text-cream/70 hover:text-primary transition-colors"
                >
                  About Us
                </a>
              </li>
              <li>
                <a
                  href={`${anchorBase}#system`}
                  className="inline-block py-2 text-cream/70 hover:text-primary transition-colors"
                >
                  The SYSTEM
                </a>
              </li>
              <li>
                <a
                  href={`${anchorBase}#pricing`}
                  className="inline-block py-2 text-cream/70 hover:text-primary transition-colors"
                >
                  Pricing
                </a>
              </li>
              <li>
                <a
                  href={`${anchorBase}#contact`}
                  className="inline-block py-2 text-cream/70 hover:text-primary transition-colors"
                >
                  Contact
                </a>
              </li>
            </ul>
          </div>

          {/* Services */}
          <div>
            <h4 className="font-semibold text-cream mb-4">Services</h4>
            <ul>
              <li>
                <Link to="/system" className="inline-block py-2 text-cream/70 hover:text-primary transition-colors">Search & Visibility</Link>
              </li>
              <li>
                <Link to="/system" className="inline-block py-2 text-cream/70 hover:text-primary transition-colors">Yield Optimization</Link>
              </li>
              <li>
                <Link to="/system" className="inline-block py-2 text-cream/70 hover:text-primary transition-colors">Sequence & Nurture</Link>
              </li>
              <li>
                <Link to="/system" className="inline-block py-2 text-cream/70 hover:text-primary transition-colors">Metrics & Improvement</Link>
              </li>
            </ul>
          </div>
        </div>

        <p className="mt-8 text-cream/60 text-sm flex flex-wrap items-center gap-x-4">
          <span>Digital marketing in:</span>
          {locations.map((l) => (
            <Link key={l.slug} to={locationPath(l.slug)} className="inline-block py-2 hover:text-primary transition-colors">
              {l.city}, TN
            </Link>
          ))}
        </p>

        <div className="border-t border-cream/10 mt-12 pt-8 flex flex-col sm:flex-row justify-between items-center gap-4">
          <p className="text-cream/60 text-sm">
            © {new Date().getFullYear()} Orange Door Marketing. All rights
            reserved.
          </p>
          <p className="text-cream/60 text-sm flex gap-4">
            <a href="/privacy-policy" className="inline-block py-2 hover:text-primary transition-colors">Privacy Policy</a>
            <a href="/terms-of-service" className="inline-block py-2 hover:text-primary transition-colors">Terms of Service</a>
          </p>
        </div>
      </div>
    </footer>
  );
}
