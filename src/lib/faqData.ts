import { pricingData } from "@/lib/pricingData";

/**
 * Homepage FAQ. Answers reuse terms already published on /pricing (12-month commitment,
 * plan changes, custom packages) and the live price constants, so there is one source of truth.
 */
export const homeFaqs = [
  {
    question: "What do I actually have to do?",
    answer:
      "Very little. We handle strategy, execution, optimization and reporting across all six SYSTEM steps. You get a monthly report showing what we did and how it's working, and on the Growth level we brief you on monthly calls.",
  },
  {
    question: "How much does it cost?",
    answer: `One monthly fee, based on where your Gap Analysis says you are: SYSTEM Foundation is $${pricingData.foundation.price}, Growth is $${pricingData.growth.price}, and Transformation is $${pricingData.transformation.price}.`,
  },
  {
    question: "Is there a contract or commitment?",
    answer:
      "All plans include a 12-month commitment with $0 upfront cost. That gives us the time to properly implement and optimize your SYSTEM for lasting results.",
  },
  {
    question: "What is the Gap Analysis, and is it really free?",
    answer:
      "It's our free assessment of your business across all six SYSTEM areas: Search & Visibility, Yield Optimization, Sequence & Nurture, Transaction Activation, Engagement & Retention, and Metrics & Improvement. It takes a few minutes and tells us which level fits you.",
  },
  {
    question: "Can I change plans later?",
    answer:
      "Yes. You can upgrade or downgrade at any time, and the change takes effect at the start of your next billing cycle.",
  },
  {
    question: "What if I need something custom?",
    answer:
      "We're happy to build a custom package for businesses with unique needs. Schedule a strategy call and we'll talk through it.",
  },
];
