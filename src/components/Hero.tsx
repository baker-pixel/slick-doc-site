import { motion } from "framer-motion";
import { ArrowRight, MapPin, Search, TrendingUp, Mail, CreditCard, Heart, BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";

const steps = [
  { letter: "S", title: "Search & Visibility", note: "We get you found", icon: Search },
  { letter: "Y", title: "Yield Optimization", note: "We convert visitors", icon: TrendingUp },
  { letter: "S", title: "Sequence & Nurture", note: "We warm up leads", icon: Mail },
  { letter: "T", title: "Transaction Activation", note: "We help you close", icon: CreditCard },
  { letter: "E", title: "Engagement & Retention", note: "We build loyalty", icon: Heart },
  { letter: "M", title: "Metrics & Improvement", note: "We track & report", icon: BarChart3 },
];

export function Hero() {
  return (
    <section className="relative min-h-[100svh] flex items-center pt-20 overflow-hidden">
      {/* Static backdrop: gradients + dot grid, zero runtime animation cost */}
      <div className="hero-backdrop absolute inset-0" aria-hidden="true" />

      <div className="container-wide mx-auto section-padding relative z-10">
        <div className="grid lg:grid-cols-2 gap-12 items-center">
          {/* Left column - Text content */}
          <div className="max-w-xl">
            {/* Badge */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-secondary border border-border mb-8"
            >
              <MapPin size={16} className="text-primary" />
              <span className="text-sm font-medium text-muted-foreground">
                Proudly serving East Tennessee SMBs
              </span>
            </motion.div>

            {/* Headline */}
            <motion.h1
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1 }}
              className="text-4xl sm:text-5xl xl:text-6xl font-display font-semibold text-foreground leading-[1.08] tracking-tight mb-6"
            >
              We Handle{" "}
              <span className="text-gradient">Everything</span>. You Focus on
              Your Business.
            </motion.h1>

            {/* Subheadline */}
            <motion.p
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.2 }}
              className="text-lg sm:text-xl text-muted-foreground mb-10 leading-relaxed font-sans"
            >
              <span className="font-semibold text-foreground">You do nothing. We do it all.</span>{" "}
              Orange Door's done-for-you 6-Step SYSTEM handles every aspect of your
              digital marketing—so you never have to think about it again.
            </motion.p>

            {/* CTAs */}
            <motion.div
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.3 }}
              className="flex flex-col sm:flex-row gap-4"
            >
              <Link to="/quick-analysis" className="w-full sm:w-auto">
                <Button
                  size="lg"
                  className="w-full sm:w-auto bg-cta hover:bg-cta-hover text-white text-base sm:text-lg px-6 sm:px-8 py-5 sm:py-6 btn-glow transition-all"
                >
                  Get Your Free Gap Analysis
                  <ArrowRight className="ml-2" size={20} />
                </Button>
              </Link>
              <a href="#system" className="w-full sm:w-auto">
                <Button
                  size="lg"
                  variant="outline"
                  className="w-full sm:w-auto border-border hover:bg-secondary text-foreground text-base sm:text-lg px-6 sm:px-8 py-5 sm:py-6"
                >
                  Learn About the SYSTEM
                </Button>
              </a>
            </motion.div>

            {/* Social Proof */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.6, delay: 0.5 }}
              className="mt-12 pt-6 border-t border-border"
            >
              <p className="text-sm text-muted-foreground mb-4">
                Founded by UT Haslam College of Business graduates
              </p>
              <div className="flex items-center gap-6">
                <div className="flex items-center gap-2">
                  <div className="w-10 h-10 rounded-full bg-[#FF8200] flex items-center justify-center">
                    <span className="text-white font-bold text-sm">UT</span>
                  </div>
                  <span className="text-sm font-medium text-foreground">
                    University of Tennessee
                  </span>
                </div>
              </div>
            </motion.div>
          </div>

          {/* Right column - what the SYSTEM covers */}
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.3 }}
            className="hidden lg:block relative"
          >
            <div className="absolute -inset-6 rounded-[2rem] bg-primary/10 blur-2xl" aria-hidden="true" />
            <div className="relative rounded-2xl border border-border bg-card/90 backdrop-blur shadow-elevated p-6">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    The 6-Step SYSTEM
                  </p>
                  <p className="font-display font-semibold text-foreground text-lg">
                    Everything we run for you
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Done for you
                </span>
              </div>
              <ul className="space-y-2">
                {steps.map((step, i) => (
                  <motion.li
                    key={step.title}
                    initial={{ opacity: 0, x: 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.4, delay: 0.5 + i * 0.07 }}
                    className="flex items-center gap-4 rounded-xl border border-border/60 bg-background px-4 py-3 transition-colors hover:border-primary/40"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary font-display font-bold text-primary-foreground">
                      {step.letter}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-foreground leading-tight">{step.title}</span>
                      <span className="block text-sm text-muted-foreground">{step.note}</span>
                    </span>
                    <step.icon size={18} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  </motion.li>
                ))}
              </ul>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
