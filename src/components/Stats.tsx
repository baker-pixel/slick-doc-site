import { motion } from "framer-motion";
import { useInView } from "framer-motion";
import { useRef } from "react";

const stats = [
  {
    value: "87%",
    label: "of shoppers begin the purchase process online",
    source: "Salesforce & Publicis.Sapient, 2018",
  },
  {
    value: "76%",
    label: "of people who search for something nearby on their phone visit a related business within a day",
    source: "Google / Purchased, 2016",
  },
  {
    value: "28%",
    label: "of those nearby searches result in a purchase",
    source: "Google / Purchased, 2016",
  },
];

export function Stats() {
  const ref = useRef(null);
  const isInView = useInView(ref, { once: true, margin: "-100px" });

  return (
    <section className="section-padding bg-accent text-accent-foreground">
      <div className="container-wide mx-auto" ref={ref}>
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={isInView ? { opacity: 1, y: 0 } : {}}
          transition={{ duration: 0.5 }}
          className="text-center mb-12"
        >
          <h2 className="text-3xl sm:text-4xl font-display font-semibold mb-4">
            Why Digital Marketing Matters
          </h2>
          <p className="text-accent-foreground/70 max-w-2xl mx-auto">
            Your customers are online. The question is: can they find you?
          </p>
        </motion.div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto">
          {stats.map((stat, index) => (
            <motion.div
              key={stat.label}
              initial={{ opacity: 0, y: 30 }}
              animate={isInView ? { opacity: 1, y: 0 } : {}}
              transition={{ duration: 0.5, delay: index * 0.1 }}
              className="text-center p-6 rounded-2xl border border-white/10 bg-white/[0.04] backdrop-blur-sm"
            >
              <div className="text-4xl sm:text-5xl font-display font-bold text-primary mb-3 tabular-nums tracking-tight">
                {stat.value}
              </div>
              <p className="text-accent-foreground/90 mb-2">{stat.label}</p>
              <p className="text-xs text-accent-foreground/60">{stat.source}</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
