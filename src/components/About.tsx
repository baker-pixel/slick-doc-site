import { motion } from "framer-motion";
import { useInView } from "framer-motion";
import { useRef } from "react";
import { CheckCircle2 } from "lucide-react";


export function About() {
  const ref = useRef(null);
  const isInView = useInView(ref, { once: true, margin: "-100px" });

  return (
    <section id="about" className="section-padding bg-background">
      <div className="container-wide mx-auto" ref={ref}>
        <div className="grid lg:grid-cols-2 gap-12 lg:gap-20 items-center">
          {/* Content */}
          <motion.div
            initial={{ opacity: 0, x: -30 }}
            animate={isInView ? { opacity: 1, x: 0 } : {}}
            transition={{ duration: 0.6 }}
          >
            <span className="eyebrow mb-4">
              About Orange Door
            </span>
            <h2 className="text-3xl sm:text-4xl lg:text-5xl font-display font-semibold text-foreground mb-6">
              Your Complete Marketing Team—Without the Headache
            </h2>
            <p className="text-muted-foreground text-lg mb-6 leading-relaxed">
              <span className="font-semibold text-foreground">You have a business to run.</span>{" "}
              You shouldn't have to become a marketing expert, manage freelancers, 
              or figure out which tools to use. That's our job—not yours.
            </p>
            <p className="text-muted-foreground text-lg mb-8 leading-relaxed">
              Orange Door is your fully outsourced marketing department, from
              strategy to execution to reporting.
            </p>

            <div className="p-6 rounded-xl bg-primary/5 border border-primary/20">
              <h3 className="font-display font-semibold text-xl text-foreground mb-2">
                Our Promise
              </h3>
              <p className="text-muted-foreground italic">
                &ldquo;You focus on running your business. We handle 100% of your 
                digital marketing. No tasks. No training. No hassle.&rdquo;
              </p>
            </div>
          </motion.div>

          {/* You / We split */}
          <motion.div
            initial={{ opacity: 0, x: 30 }}
            animate={isInView ? { opacity: 1, x: 0 } : {}}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="grid gap-4"
          >
            <div className="surface-card p-6 sm:p-8">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">You</p>
              <ul className="space-y-3 text-foreground">
                <li className="flex gap-3"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />Run your business</li>
                <li className="flex gap-3"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />Read your monthly report</li>
              </ul>
            </div>
            <div className="rounded-xl border-2 border-primary/40 bg-primary/5 p-6 sm:p-8">
              <p className="text-xs font-semibold uppercase tracking-wider mb-3" style={{ color: "hsl(var(--orange-text))" }}>We</p>
              <ul className="space-y-3 text-foreground">
                <li className="flex gap-3"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />Strategy, execution and optimization</li>
                <li className="flex gap-3"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />Reporting that shows exactly what we did</li>
                <li className="flex gap-3"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />All six steps of the SYSTEM</li>
              </ul>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
